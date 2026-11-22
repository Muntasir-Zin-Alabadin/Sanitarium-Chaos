# Requirements Document

## Introduction

Sanitarium Chaos is an AI-assisted API resilience testing and forensic remediation platform presented as a haunted medical research facility. It targets the Kiroween 2026 hackathon (Costume Contest category). Today is 2026-11-18. The submission deadline is December 4, 2026 at 2:00 PM PT (user-confirmed from the official Kiroween 2026 Devpost page, Decision D-10), so about 16 days remain, which makes P0 scope control critical (Requirement 36.9). The project must be 100% newly created during the October 30 to December 4, 2026 submission period. Judging continues through 2027-01-29, so the public deployment must stay up and usable through that date at zero cost.

The product investigates an API incident, recommends a treatment, and verifies recovery. The defining journey is: Admission (in P0, opening one of the three Demo_Lab Patients that Session initialization already created; no new Patient is created), Baseline, Generate Tests, Execute, Flatline, Autopsy, Apply Treatment, Verify Cure, Recovery. Generate Tests and Execute are phases of one Examination request (Baseline, Generate Tests, Execute, and classification run inside the single synchronous Examination request of Requirement 7.9), not separate user requests. Autopsy is a separate request with its own time cap (Requirement 15.12).

This document is a plan only. No application source code is written in this phase. Each requirement carries a priority (P0, P1, P2) from brief section 14. Individual criteria inside a requirement may carry a `[P1]` tag, which overrides the priority of the requirement for that criterion only. P1 and P2 work must not start while any P0 requirement is incomplete.

The primary objective is the complete built-in Demo_Lab journey, deployed reliably. P0 implements only the Demo_Lab through DemoLabExecutor. External target testing (ExternalHttpExecutor, external Patient creation from a user-supplied URL, Axios execution, and all SSRF protections) ships together in P1, after P0 is complete (Decision D-8: P0 ships completely first, with no ExternalHttpExecutor and no Axios in P0). In P0, "admission" never creates a Patient. It selects one of the three Demo_Lab Patients seeded at Session initialization.

### How to read this document

- Requirements 1 to 38 hold the testable EARS acceptance criteria. Requirements 37 (execution mode transparency) and 38 (global resource protection) were added after review and are numbered at the end to keep existing numbers stable.
- Appendix A lists brief assumptions that were challenged and how this document resolves them.
- Appendix B lists decisions D-1 to D-19 and their resolutions. A resolution that depends on an unverified external fact is marked "RESOLVED (conditional on gate V-n)", where the gate is defined in the design document.
- Appendix C lists unresolved risks.
- Appendix D lists proposed numeric limits. These are proposals, not values from the brief, and need confirmation.
- Appendix E maps brief sections to requirements and gives the final priority classification.
- Appendix F compares in-process execution options and records a recommendation and a fallback.
- Appendix G compares telemetry transport options (polling, Server-Sent Events) and records the baseline choice.

## Glossary

- **Sanitarium**: The whole product, comprising the Frontend, the Backend, and the Database.
- **Frontend**: The Next.js (App Router, TypeScript, Material UI, Framer Motion) client application, built as static assets and served by a Render Static Site.
- **Backend**: The NestJS (TypeScript) REST service deployed as a Render Free Web Service. The Backend is the only component that holds Gemini or Database credentials.
- **Database**: The PostgreSQL database hosted on Neon Free and accessed through Prisma.
- **Session**: An anonymous record identified by a Session_Token, with fields ID, created time, last-activity time, expiration time, and Session_Token_Hash.
- **Active Session**: A Session whose expiration time is later than the Database current time.
- **Session_Token**: A cryptographically random 256-bit value generated in the browser with Web Crypto and stored in localStorage. The Session_Token is a bearer secret for demo data isolation. The Session_Token is not authorization to reach any external target.
- **Session_Token_Hash**: The SHA-256 hash of a Session_Token. The Database stores only the Session_Token_Hash and never the raw Session_Token. The raw Session_Token must never appear in logs or URLs.
- **Session_Service**: The Backend component that creates, resumes, extends, and expires Sessions.
- **Cleanup_Service**: The Backend component that deletes expired Sessions and their dependent rows.
- **Patient**: An API endpoint under test. A Patient has a label, HTTP method, target, optional headers, optional JSON payload, optional framework, optional OpenAPI spec, optional source-code context, and an Expected_Baseline. In P0 every Patient is a Demo_Lab Patient, and the Patient set of a Session is exactly the three seeded records. In P1 a Session may additionally hold external Patients created from user input.
- **Admission**: In P0, the UI and state event of selecting (opening) one of the three existing Demo_Lab Patients of the Session. P0 Admission creates no Patient record. Admission is Frontend state only: the Backend persists no selected Patient and no AdmissionEvent entity, and only validates the Patient identifier and returns the Patient when asked (Requirement 6.1). In P1, creating an external Patient is a separate action that does create a Patient record.
- **Demo_Lab**: The set of three built-in synthetic Patients (Authentication/Login, Ledger/Transfer, Profile/Update), implemented as application-level API simulations inside the Backend. Each Demo_Lab Patient is defined by a seed definition. The three Demo_Lab Patient records are created once at Session initialization, persist for the whole Session lifetime, and cannot be deleted by the user.
- **Primary_Vulnerability**: The one explicitly defined simulated weakness of a Demo_Lab Patient, declared in its seed definition together with its trigger condition, its triggering payload, its untreated behavior, its treated behavior, and its one corresponding treatment. A treatment resolves only the Primary_Vulnerability.
- **Expected_Baseline**: The expected status code and the expected response behavior (a set of deterministic body assertions, such as required JSON properties and content type) that a valid Baseline_Test request must satisfy. For Demo_Lab Patients the Expected_Baseline comes from the seed definition. For future external Patients (P1) the Expected_Baseline is optional user input.
- **Treatment_State**: The persisted record, one per Patient per Session, that controls which Demo_Lab validation behaviors are active. For the MVP one Treatment_State per Patient is sufficient and it covers the Primary_Vulnerability only. Finding-level granularity is a future enhancement.
- **ResetEvent**: A persisted record created each time a Patient is reset, with Patient, Session, time, and the Treatment_State before the reset. Prior Examinations, findings, AutopsyReports, and Verification_Attempts are preserved and remain linked to the Patient.
- **Examination**: One run against one Patient consisting of a Baseline_Test, test generation, execution of the generated Adversarial_Tests (one TestRun), and classification. Generate Tests and Execute are phases of one Examination request, not separate user requests. Autopsy generation is not part of the Examination (Requirement 15.12). An Examination executes synchronously inside the HTTP request that starts it and the response returns the completed Examination with a terminal status (Requirement 7.9). A status of RUNNING is observable only by a client that reloads or reconnects during the request, or after an interrupted restart.
- **Baseline_Test**: A valid request executed first against a Patient. Its response is persisted for comparison.
- **Adversarial_Test**: A TestCase that sends a deliberately malformed or hostile-looking payload to a Patient.
- **TestCase**: A record with unique test ID, name, category, payload, purpose, expected outcome, security or validation concern, and a generation source. The expected outcome is computed by Outcome_Rules and is not trusted from Gemini.
- **Outcome_Rules**: The deterministic rule set that assigns the expected outcome of a TestCase from its test category and the Patient contract. The Patient contract rules are stored in the Demo_Lab seed definition (Requirement 5.7).
- **Original_Payload**: The exact payload stored on a Patient or TestCase, kept unredacted so that Verify Cure can replay it exactly. Demo_Lab Original_Payloads are synthetic.
- **Sanitized_Copy**: A redacted copy of a payload, response, or stack trace produced by the Redactor for Gemini prompts, logs, and exports. A Sanitized_Copy never replaces the Original_Payload.
- **TestRun**: One execution of a set of TestCases for an Examination.
- **ExecutionResult**: The normalized outcome of one TestCase, with status, body, relevant headers, latency, and execution metadata including the executor kind and the Execution_Mode.
- **Execution_Mode**: The recorded value that states how a request was executed: DIRECT_SERVICE_INVOCATION, IN_PROCESS_HTTP_INJECTION, or EXTERNAL_HTTP (P1).
- **Test_Generator**: The Backend component that produces TestCases from Gemini output or from deterministic templates.
- **Gemini_Client**: The Backend component that calls the Google Gemini API.
- **Fallback_Generator**: The Backend component that produces schema-aware deterministic TestCases and rule-based diagnoses without Gemini.
- **DemoLabExecutor**: The executor that runs Demo_Lab logic in-process. DemoLabExecutor is the only executor implemented in P0.
- **ExternalHttpExecutor** (P1): The executor that sends Axios requests to approved external targets. ExternalHttpExecutor implements the same execution contract as DemoLabExecutor and ships in P1 together with external URL admission and the Egress_Guard.
- **Egress_Guard** (P1): The Backend component that validates every external URL before the ExternalHttpExecutor sends a request.
- **Allowlist** (P1): The configured set of exact hostnames the ExternalHttpExecutor may contact.
- **Classifier**: The Backend component that assigns a Failure_Class to an ExecutionResult by deterministic rules.
- **Failure_Class**: One of VALID_REJECTION, UNEXPECTED_CRASH, IMPROPER_VALIDATION, SUSPICIOUS_ACCEPTANCE, POTENTIAL_SECURITY_ISSUE.
- **Flatline**: A Demo_Lab result in which the simulated Patient returns an unexpected server error, classified as UNEXPECTED_CRASH. A Flatline is a simulated outcome and never terminates a Backend process.
- **Autopsy_Service**: The Backend component that produces an AutopsyReport.
- **AutopsyReport**: A Zod-validated report of probable root cause, evidence, interpretation, severity, confidence, remediation, optional before/after code, and forensic commentary.
- **Treatment_Service**: The Backend component that applies and resets Treatment_State.
- **Verification_Service**: The Backend component that runs Verify Cure.
- **Verification_Attempt**: A persisted record of one Verify Cure run, with before evidence, after evidence, per-assertion results, the Execution_Mode of each piece of evidence, and an overall result.
- **Redactor**: The Backend component that removes passwords, credentials, tokens, and personal information from text to produce a Sanitized_Copy.
- **Global_Limiter**: The Backend component that enforces global resource limits across all Sessions (Requirement 38).
- **Database_Size_Guard**: The configured Database size threshold (Appendix D, proposed 800 MB, measured as the PostgreSQL database size) above which the Backend rejects creation of new Sessions (Requirement 25.9).
- **Health_Endpoints**: The Backend liveness endpoint and readiness endpoint.
- **Awakening_Screen**: The Frontend themed initialization screen shown while the Backend is unreachable or waking.
- **Telemetry_Event**: A record of a real Backend event that the Frontend may visualize. In P0 Telemetry_Events are derived from persisted ExecutionResults returned in the response of the synchronous Examination request, or from the polling endpoint when the Frontend observes an Examination in RUNNING state (Requirement 29.7). No streaming transport is used in P0.
- **Watcher**: The Frontend cursor-tracking mechanical eye component.
- **EKG_State**: The telemetry state of one Patient that the pure function `deriveEkgState` computes only from recorded ExecutionResults, findings, Verification_Attempts, Treatment_State, and ResetEvents: IDLE, RECOVERED, FLATLINE, ADVERSE, or STABLE, with conditions evaluated in that order (design 4.3.4).
- **Current_Reset_Epoch**: For one Patient, the period after the latest ResetEvent of that Patient, or since seeding when no ResetEvent exists.
- **Room**: The Frontend view of one Patient (the patient workspace). The Admissions ward is the dashboard view of all three Patients.
- **Decay_Stage**: The visual condition of a Room or of the Admissions ward, one of STERILE, STAINED, DIMMING, or DARK, listed in increasing order of decay (amendment A-15).
- **Stage_Color_Set**: The fixed, declared set of foreground and background colors used while one Decay_Stage is shown, including the colors for the healthy, adverse, and flatline state roles (amendment A-15).
- **Newly_Observed_Flatline**: A Flatline ExecutionResult that the Frontend first receives during the current page lifetime in the response of an Examination request, of a polling request, or of a Verify Cure request (Q2, resolved 2026-11-22). A Flatline loaded with existing history at page load or after a reload is not newly observed.
- **Journey_Step_Bar**: The Frontend indicator of the journey steps Admit, Examine, Crash found, Autopsy, Treat, Verify, and Recovered (amendment A-15).
- **Status_Area**: The compact Frontend region that holds global notices (amendment A-15).
- **Sound_Toggle**: The visible Frontend control that mutes and unmutes all Frontend sound (amendment A-15).
- **Kiro_Evidence_Doc**: The file `docs/kiro-development.md`.

## Requirements

### Requirement 1: Repository and project structure (P0)

**User Story:** As a developer, I want a clean, documented repository, so that judges and contributors can build and run Sanitarium Chaos.

#### Acceptance Criteria

1. THE Sanitarium repository SHALL contain separate Frontend and Backend packages, a Prisma schema, an open-source LICENSE file, a README, and a `.env.example` file at the repository root.
2. THE `.env.example` file SHALL list every environment variable the Frontend and Backend read, with placeholder values and no real credentials.
3. THE Sanitarium repository SHALL commit the `.kiro/` directory at the repository root.
4. THE README SHALL document install steps, local run steps, build commands, start commands, environment variables, Prisma migration steps, and test commands.
5. IF a file in the repository contains a Gemini API key, a Database connection string with credentials, or a Session_Token, THEN THE continuous-integration or pre-commit check SHALL fail.

### Requirement 2: Anonymous Session creation and reuse (P0)

**User Story:** As a first-time visitor, I want to start using the app without registering, so that I can reach the demo in seconds.

#### Acceptance Criteria

1. WHEN the Frontend loads and localStorage holds no Session_Token, THE Frontend SHALL generate a Session_Token using the browser Web Crypto random generator with 256 bits of entropy and store the Session_Token in localStorage.
2. WHEN the Frontend holds a new Session_Token, THE Frontend SHALL call the Backend to create a Session.
3. WHEN the Backend creates a Session, THE Session_Service SHALL create exactly three Demo_Lab Patient records for that Session (Requirement 5.1).
4. WHEN the Frontend loads and localStorage holds a Session_Token for an unexpired Session, THE Session_Service SHALL resume that Session without creating additional Patients.
5. WHEN the Backend receives a create-Session request for a Session_Token that already has a Session, THE Session_Service SHALL return the existing Session and create zero new Patients (idempotent seeding).
6. IF the Backend receives a Session_Token that is malformed, THEN THE Session_Service SHALL respond with HTTP 400 and a descriptive error.
7. IF the Backend receives a Session_Token for an expired or unknown Session on any endpoint other than create-Session, THEN THE Backend SHALL respond with HTTP 401 and THE Frontend SHALL create a new Session and inform the user that the previous Session expired.
8. THE Frontend SHALL send the Session_Token in a request header, THE Backend SHALL compute the Session_Token_Hash of each presented Session_Token and use only the Session_Token_Hash for lookup and storage, and THE Backend SHALL omit the raw Session_Token from logs, URLs, error messages, and Telemetry_Events.
9. THE Backend SHALL apply per-Session quotas, global limits (Requirement 38), and input validation independently of the Session_Token, so that holding a Session_Token grants no capability beyond the Session quotas and, in P0, grants no way to make the Backend contact any target other than the Gemini API through the Backend's own Gemini_Client.
10. THE Session_Service SHALL ensure that, for any number and any order of create-Session, resume-Session, and Patient Admission (selection) requests for one Session, the Session holds exactly three Demo_Lab Patient records (no duplicate records), including under concurrent create-Session requests that carry the same Session_Token_Hash.
11. WHEN the Backend receives a create-Session request for a Session_Token that has no active Session, THE Session_Service SHALL apply the Session creation budget (Requirement 38.21), the maximum active Sessions limit (Requirement 25.3), and the Database_Size_Guard (Requirement 25.9) before it creates the Session, and THE Session_Service SHALL NOT reject the resume of an existing active Session for any of those reasons.

### Requirement 3: Session expiration and activity (P0)

**User Story:** As an operator, I want idle Sessions to expire, so that the free database stays within its limits.

#### Acceptance Criteria

1. THE Session_Service SHALL store, for each Session, an ID, created time, last-activity time, and expiration time.
2. THE Session_Service SHALL set the expiration time to 24 hours after the last-activity time.
3. WHEN a Session performs a meaningful activity, THE Session_Service SHALL set the last-activity time to the current time and extend the expiration time accordingly.
4. THE Session_Service SHALL treat Health_Endpoints requests, Session resume requests, and read-only list requests as non-meaningful activity.
5. THE Session_Service SHALL treat selecting a Demo_Lab Patient (Admission, a validate-and-return request that persists no selection, Requirement 6.1) as meaningful activity because it is an explicit user action, and SHALL record it through the throttled last-activity update of criterion 6. THE Session_Service SHALL also treat running an Examination, applying a Treatment, running Verify Cure, and resetting a Patient as meaningful activity.
6. WHERE last-activity writes are throttled, THE Session_Service SHALL write the last-activity time at most once per configured interval per Session.
7. THE Backend SHALL compute expiration against Database time and SHALL NOT depend on in-process memory that is lost when Render stops the instance.

### Requirement 4: Opportunistic cleanup (P0)

**User Story:** As an operator, I want expired data removed without a scheduled worker, so that the free-tier footprint stays small.

#### Acceptance Criteria

1. WHEN a new Session is created, THE Cleanup_Service SHALL check whether the last recorded cleanup is older than the configured cleanup interval (default 1 hour).
2. WHEN a cleanup is due, THE Cleanup_Service SHALL delete Sessions whose expiration time is earlier than the Database current time, and the Database SHALL remove dependent rows through ON DELETE CASCADE.
3. THE Cleanup_Service SHALL coordinate competing cleanups with a Database-backed lease row or a transaction-scoped PostgreSQL advisory lock, so that at most one cleanup runs at a time.
4. THE Cleanup_Service SHALL NOT use session-level advisory locks through a pooled connection.
5. THE Cleanup_Service SHALL NOT delete any Session whose expiration time is later than the Database current time.
6. IF a cleanup fails, THEN THE Cleanup_Service SHALL log the failure, release any lease, and allow Session creation to succeed.
7. THE Cleanup_Service SHALL delete at most a configured number of Sessions per cleanup run, so that the creating request is not blocked for an unbounded time.

### Requirement 5: Demo Lab seed data (P0)

**User Story:** As a judge, I want three ready-made Patients, so that I can experience the full journey with no configuration.

#### Acceptance Criteria

1. WHEN a Session is initialized, THE Session_Service SHALL create exactly three Demo_Lab Patient records for that Session (Authentication/Login, Ledger/Transfer, and Profile/Update), and THE Backend SHALL keep those three records for the entire lifetime of the Session until the Session is deleted by expiration, so that the user cannot delete them and Reset Patient (Requirement 19) restores Treatment_State without removing the record.
2. THE Demo_Lab SHALL use only synthetic data.
3. THE Demo_Lab Ledger/Transfer Patient SHALL perform no real financial operation and SHALL contact no external service.
4. THE Backend SHALL store Treatment_State, Examination history, findings, AutopsyReports, Verification_Attempts, and ResetEvents separately for each Patient.
5. WHEN a Demo_Lab Patient is seeded, THE Session_Service SHALL set that Patient to its initial vulnerable Treatment_State.
6. THE Frontend SHALL make the Demo_Lab available to the visitor without any external configuration.
7. THE seed definition of each Demo_Lab Patient SHALL declare the baseline payload, the Expected_Baseline (expected status code and expected response behavior), exactly one Primary_Vulnerability with its trigger condition and triggering payload, the untreated behavior, the treated behavior (expected rejection status and body), the one corresponding treatment, the synthetic source-code context, and a per-category expected-outcome rule set (the Patient contract used by the Outcome_Rules) with one rule for each Test_Generator category: missing required property, null, type mismatch, negative value, boundary value, nested object, oversized input, mass assignment, and SQL canary.
8. THE Demo_Lab seed definitions SHALL contain only synthetic credentials and synthetic personal data, and SHALL flag each such value as synthetic.
9. THE Demo_Lab SHALL produce, for payloads that do not match the trigger condition of the Primary_Vulnerability, results determined by deterministic validation rules that do not depend on the Treatment_State, so that findings unrelated to the Primary_Vulnerability are unchanged by the treatment.
10. THE Backend SHALL persist exactly one Treatment_State per Patient.
11. THE Backend SHALL enforce uniqueness of the Demo_Lab seed key per Session (one record per Session and Demo_Lab seed definition) in the Database, so that repeated or concurrent Session initialization and repeated Admission of the same Demo_Lab Patient leave the Demo_Lab Patient record count of the Session at three.
12. THE Backend SHALL expose no endpoint that deletes a Demo_Lab Patient.

### Requirement 6: Patient Admission (P0: select a seeded Demo_Lab Patient, with a P1 block: create an external Patient)

**User Story:** As a developer, I want to open one of the ready-made Demo_Lab Patients for examination, so that Sanitarium Chaos can examine it without any setup (and, in P1, register my own endpoint as an additional Patient).

In P0, Admission is selection of an existing seeded Patient (Requirement 5.1). It is a UI and state event. The selected Patient is held as Frontend state, the Backend validates and returns the selected Patient, and no AdmissionEvent entity is persisted (the simpler option). P0 Admission creates no Patient record and no duplicate.

#### Acceptance Criteria

1. WHEN a user admits a Demo_Lab Patient in P0, THE Backend SHALL validate the supplied Patient identifier and return the existing Patient record of that Session (with its method, baseline payload, Expected_Baseline, framework, and source-code context, as already copied from the seed definition at seeding), and THE Backend SHALL create no new Patient record.
2. THE Backend SHALL keep the seed-defined values on each seeded Patient as an Original_Payload or Original_Value without redaction, because Demo_Lab values are synthetic, and P0 Admission SHALL NOT modify any Patient field.
3. IF the Patient identifier supplied to a P0 Admission does not exist, or belongs to another Session, THEN THE Backend SHALL respond with HTTP 404 as defined in Requirement 20.2, and IF the identifier is malformed, THEN THE Backend SHALL respond with HTTP 400 and identify the invalid field.
4. IF a P0 Admission request contains any field other than the Patient identifier (including a custom payload, URL, header, label, method, OpenAPI spec, or source-code context), THEN THE Backend SHALL reject the request with HTTP 400 and identify the unknown field, so that P0 accepts no user-supplied payload, URL, or headers. The size and format limits for the Patient identifier and for the other P0 request inputs are covered by Requirement 25.8.
5. THE Backend SHALL support REST endpoints and the Node.js/NestJS framework value in the MVP.
6. THE Backend SHALL hold the number of Demo_Lab Patients per Session fixed at three in P0, and no configurable per-Session Patient limit SHALL apply to Demo_Lab Patients. [P1] WHERE external Patients are enabled, IF creating an external Patient would exceed the configured per-Session external Patient limit (Appendix D), THEN THE Backend SHALL reject the creation with a descriptive error.
7. THE Backend SHALL keep Original_Payloads available for exact replay by Verify Cure, and SHALL apply the Redactor only when it produces a Sanitized_Copy for Gemini prompts, logs, and exports.
8. [P1] WHERE external testing is enabled under Requirement 13.17, WHEN an external Patient is created with an external URL, THE Backend SHALL accept the registration and SHALL report at execution time whether the Egress_Guard permits the target (see Requirement 13).
9. IF a P0 request supplies an external URL, THEN THE Backend SHALL reject the request with HTTP 400 and a message that only Demo_Lab selections are available in this release (an instance of Requirement 6.4).
10. [P1] WHERE the user admits an external Patient, THE Backend SHALL accept an optional expected status code and an optional expected response behavior and SHALL store them as the Expected_Baseline of the Patient.
11. [P1] WHERE the user admits an external Patient and supplies headers, a JSON payload, a framework, an OpenAPI spec, or source-code context, THE Backend SHALL store each supplied value on the Patient, except that THE Backend SHALL NOT persist external credentials: THE Backend SHALL redact header values that match credential patterns before persisting them, SHALL mark such headers as not replayable, and THE Frontend SHALL require the user to re-enter the credentials for any replay of that external Patient, including Verify Cure (Decision D-18, deferred with D-8).
12. [P1] IF an external Patient has no expected status code, THEN THE Backend SHALL treat the observed Baseline_Test status as a proposed expectation that the user must confirm before any Adversarial_Test runs.
13. [P1] IF the submitted payload of an external Patient is not valid JSON, THEN THE Backend SHALL reject the creation with HTTP 400 and identify the invalid field.
14. [P1] IF the submitted label, URL, header, payload, OpenAPI spec, or source-code context of an external Patient exceeds its configured size limit, THEN THE Backend SHALL reject the creation with HTTP 413 or HTTP 400 and identify the exceeded limit.
15. WHEN the same Demo_Lab Patient is admitted repeatedly (any number of times, sequentially or concurrently), THE Backend SHALL leave the Demo_Lab Patient record count of the Session at three and SHALL leave every Patient field and Treatment_State unchanged (idempotent Admission).

### Requirement 7: Baseline Examination (P0)

**User Story:** As a developer, I want a valid baseline first, so that later failures can be compared with normal behavior.

#### Acceptance Criteria

1. WHEN a user starts an Examination, THE Backend SHALL execute the Baseline_Test before any Adversarial_Test.
2. WHEN the Baseline_Test completes, THE Backend SHALL persist the expected response, actual response, status, body, latency, and relevant headers.
3. IF the Baseline_Test does not return the Expected_Baseline, THEN THE Backend SHALL mark the Examination as BASELINE_FAILED and SHALL NOT execute Adversarial_Tests until the user confirms continuation. WHEN the user confirms continuation, THE Backend SHALL execute the continuation as a second synchronous request (Requirement 7.9) with its own maximum Examination duration (Requirement 7.7) and its own lease (Requirement 38.12).
4. THE Backend SHALL record, for each Patient, the Expected_Baseline (expected status code, for example 200 or 201, and expected response behavior). For Demo_Lab Patients the Backend SHALL take both from the seed definition. Verify Cure SHALL assert against the recorded values and SHALL NOT assume HTTP 200.
5. THE Backend SHALL truncate persisted response bodies to the configured response-body limit and SHALL mark truncated bodies as truncated.
6. [P1] WHERE an external Patient has no recorded expected status code, THE Backend SHALL apply Requirement 6.12 before it marks the Baseline_Test as expected.
7. THE maximum Examination duration (Appendix D, proposed 90 seconds) SHALL cover the Examination lifecycle: from Examination start through the Baseline_Test, AI test generation, TestRun execution (the job, which keeps its own maximum of 60 seconds as a sub-budget within the 90 seconds), and classification. Autopsy generation is not covered by this cap, because it is a separate request with its own cap (Requirement 15.12). WHEN an Examination has run for the maximum Examination duration without reaching a terminal status, THE Backend SHALL treat the duration as a hard cap, abort the Examination, mark it ABORTED_TIMEOUT, persist the ExecutionResults completed so far, and release its lease within the finalize grace period FINALIZE_GRACE_MS (Appendix D, proposed 5 seconds) (Requirements 38.10 and 38.12). Each Gemini call within the Examination SHALL use the Gemini timeout of Requirement 9.1 (12 seconds default).
8. WHEN an Examination is marked INTERRUPTED (Requirements 38.7, 38.14, and 38.15) or ABORTED_TIMEOUT, THE Frontend SHALL stop polling, SHALL display the themed notice "EXAMINATION INTERRUPTED" or "EXAMINATION ABORTED: TIME LIMIT EXCEEDED" respectively, together with the number of completed and not executed TestCases and the reason in plain text, SHALL keep the completed ExecutionResults visible, and SHALL offer a control to start a new Examination.
9. THE Backend SHALL execute an Examination synchronously inside the HTTP request that starts it, and the response SHALL return the completed Examination with a terminal status and its persisted ExecutionResults, so that the P0 journey needs no background work.
10. THE Frontend SHALL use an HTTP request timeout of 105 seconds (Appendix D, never less than 100 seconds) for the request of criterion 9, which is longer than the maximum Examination duration (Appendix D).
11. IF the request of criterion 9 times out in the Frontend or the connection drops, THEN THE Frontend SHALL re-send the request with the same clientRequestId (Requirement 7.13) and SHALL fall back to polling the Examination by identifier under Requirement 29.7, and WHEN the Frontend loads or reloads into an Examination with the status RUNNING, THE Frontend SHALL also poll under Requirement 29.7.
12. IF the client disconnects while an Examination request is in flight, THEN THE Backend SHALL continue the Examination to completion within the maximum Examination duration, persist its results, and release its lease, because execution is in-process and short.
13. WHEN the Backend receives a request of criterion 9 whose clientRequestId matches an existing Examination of the same Session, THE Backend SHALL return that existing Examination (HTTP 200 with the Examination if its status is terminal, HTTP 202 with the Examination in the status RUNNING if it is still running) and SHALL NOT create a second Examination. THE Database SHALL enforce this with a uniqueness constraint on the pair (Session, clientRequestId).

### Requirement 8: AI-assisted adversarial test generation (P0)

**User Story:** As a developer, I want targeted adversarial tests, so that I can find unexpected behavior without writing cases by hand.

#### Acceptance Criteria

1. WHEN an Examination reaches its test-generation phase, THE Test_Generator SHALL send the Sanitized_Copy of the Patient payload, schema, and optional OpenAPI spec to the Gemini_Client, after applying the Redactor and the AI prompt size limit.
2. THE Test_Generator SHALL request between 8 and 10 TestCases per Examination, subject to the configured maximum.
3. THE Test_Generator SHALL cover these categories where the payload structure allows: missing required properties, nulls, type mismatches, negative values, boundary values, unexpected nested objects, size-limited oversized inputs, mass-assignment properties, and harmless SQL-injection canary strings.
4. THE Test_Generator SHALL assign each TestCase a unique test ID, name, category, payload, purpose, expected outcome, and relevant security or validation concern.
5. THE Test_Generator SHALL label each TestCase with its source, either AI_GENERATED or DETERMINISTIC_FALLBACK, and THE Frontend SHALL display that label as "AI GENERATED" or "DETERMINISTIC FALLBACK".
6. THE Test_Generator SHALL NOT mutate the Patient baseline payload when it builds TestCase payloads.
7. THE Test_Generator SHALL keep every generated string, array, and nesting depth within the configured size limits.
8. THE Test_Generator SHALL use SQL-injection canary strings that are inert, because Demo_Lab does not execute SQL.
9. THE Test_Generator SHALL compute the expected outcome of every TestCase by applying the Outcome_Rules for the test category and the Patient contract from the Demo_Lab seed definition (Requirement 5.7), regardless of the TestCase source.
10. THE Test_Generator SHALL accept from Gemini only a payload and descriptive text (name, purpose, security or validation concern) for each TestCase.
11. IF a Gemini test item contains an expected outcome or any other property outside the accepted item schema (Requirement 10.1), THEN THE Test_Generator SHALL discard that item, record the discard reason, and keep the other valid items. THE Test_Generator SHALL record AI-supplied explanatory text only in the optional note field of the accepted item schema, labeled "AI NOTE (UNTRUSTED)", and THE Classifier SHALL NOT read that note field.
12. IF the Patient contract in the Demo_Lab seed definition (Requirement 5.7) holds no rule for a test category, THEN THE Outcome_Rules SHALL assign the default expectation that the Patient returns no server error (no 5xx-style status) for that TestCase.

### Requirement 9: Gemini timeout and deterministic fallback (P0)

**User Story:** As a judge, I want the app to work even when Gemini is slow or down, so that the demo never stalls.

#### Acceptance Criteria

1. THE Backend SHALL read the Gemini timeout from the `GEMINI_TIMEOUT_MS` setting with a default of 12000 milliseconds.
2. [P1] THE Backend SHALL read the external request timeout from the separate `EXTERNAL_REQUEST_TIMEOUT_MS` setting with a default of 4000 milliseconds.
3. THE Backend SHALL NOT use one shared configuration value for both timeouts.
4. IF the Gemini_Client times out, returns an error status, or returns output that fails Zod validation, THEN THE Test_Generator SHALL use the Fallback_Generator and label the result DETERMINISTIC_FALLBACK, and SHALL record the reason category of criterion 8 ("provider error" for any non-429 error status).
5. IF the Gemini API key is absent, THEN THE Backend SHALL start, serve all endpoints, and use the Fallback_Generator.
6. IF the Gemini free-tier rate limit is reached, THEN THE Gemini_Client SHALL return a rate-limit outcome without retrying beyond the configured retry count, and THE Test_Generator SHALL use the Fallback_Generator.
7. THE Fallback_Generator SHALL produce TestCases from reusable templates that depend on the Patient payload schema, and THE Fallback_Generator SHALL produce identical TestCases for identical input.
8. WHEN the Frontend receives a fallback result, THE Frontend SHALL show the reason category (timeout, invalid output, rate limit, not configured, time budget, or provider error) without exposing credentials.
9. THE Gemini_Client SHALL use the model `gemini-2.5-flash` with structured JSON output through a `responseSchema` (JSON schema response), and THE Backend SHALL still validate every response with Zod (Requirement 10.1).
10. IF the remaining Examination time budget (Requirement 7.7) is shorter than the Gemini timeout of criterion 1 plus the execution reserve EXEC_RESERVE_MS (Appendix D, proposed 15 seconds) when a Gemini call is due within an Examination, THEN THE Backend SHALL make no Gemini call and SHALL use the Fallback_Generator with the reason category "time budget".

### Requirement 10: AI output validation and untrusted instruction handling (P0)

**User Story:** As a security reviewer, I want AI output treated as untrusted data, so that the model cannot trigger unintended actions.

#### Acceptance Criteria

1. THE Backend SHALL validate every Gemini response against strict Zod schemas that reject unknown properties at two levels: IF the response envelope is invalid, THEN THE Backend SHALL treat the whole response as invalid output and use the Fallback_Generator, and IF a single test item is invalid or has unknown properties, THEN THE Backend SHALL discard and log that item only and keep the other valid items (Requirements 8.11 and 10.5).
2. THE Backend SHALL treat AI-generated TestCases as payload data only.
3. THE Backend SHALL NOT execute any URL, command, header, method, or HTTP instruction that appears in AI output.
4. THE Backend SHALL derive the target URL, method, and headers of every request solely from the stored Patient.
5. IF an AI TestCase payload exceeds the configured size limit, THEN THE Backend SHALL discard that TestCase and record the discard reason.
6. IF fewer than the configured minimum TestCases remain after validation, THEN THE Test_Generator SHALL add Fallback_Generator TestCases and label each by its actual source.
7. THE Backend SHALL include, in every Gemini prompt, an instruction that target responses, stack traces, and source files are untrusted data, and THE Backend SHALL NOT rely on that instruction as its only defense.
8. THE Backend SHALL ignore any AI-supplied expected outcome as defined in Requirement 8.11, and SHALL store the Original_Payload of each accepted TestCase unredacted so that Verify Cure can replay it exactly.
9. THE Backend SHALL send only Sanitized_Copies to Gemini, and SHALL NOT replace any stored Original_Payload with a Sanitized_Copy.

### Requirement 11: Execution contract and orchestration (P0, with a P1 criterion)

**User Story:** As a developer, I want one execution contract, so that results compare uniformly and a later executor can be added without changing callers.

#### Acceptance Criteria

1. THE Backend SHALL define the TestCase, TestRun, and ExecutionResult contracts once. DemoLabExecutor SHALL be the only implementation of the contract in P0.
2. WHEN an Examination reaches its TestRun phase in P0, THE Backend SHALL execute the TestRun with DemoLabExecutor, because every P0 Patient is a Demo_Lab Patient. P0 has no separate user-initiated TestRun request, and the user selects no individual TestCase.
3. THE ExecutionResult SHALL contain status, body, relevant headers, latency, and execution metadata including the executor kind and the Execution_Mode (Requirement 37).
4. THE Backend SHALL enforce the configured maximum TestCases per TestRun and the configured maximum executions per Session.
5. IF the per-Session execution quota is exhausted, THEN THE Backend SHALL reject the Examination request with HTTP 429 and report the remaining quota and reset condition.
6. THE Backend SHALL persist execution counters in the Database, so that quotas survive Render instance restarts.
7. [P1] WHERE external testing is enabled under Requirement 13.17, THE ExternalHttpExecutor SHALL implement the same execution contract, and THE Backend SHALL select DemoLabExecutor for Demo_Lab Patients and ExternalHttpExecutor for external Patients.
8. THE Backend SHALL start, and SHALL execute the complete P0 journey, without requiring Axios, the Egress_Guard, an Allowlist, or any ExternalHttpExecutor registration.
9. WHEN an execution job (one TestRun) has run for the maximum job duration (Appendix D, proposed 60 seconds, a sub-budget within the maximum Examination duration of Requirement 7.7), THE Backend SHALL abort the job through a cooperative cancellation signal checked between TestCase executions, mark the unexecuted TestCases as NOT_EXECUTED, persist the completed ExecutionResults, and release the job lease (Requirements 38.10 and 38.12).
10. IF a lease renewal for a running execution job fails (Requirement 38.14), THEN THE Backend SHALL abort the job, persist the completed ExecutionResults, and release the job lease if it is still held by the same owner token.

### Requirement 12: DemoLabExecutor (P0)

**User Story:** As a judge, I want the Demo Lab to run without any network dependency, so that the full demo works reliably.

#### Acceptance Criteria

1. THE DemoLabExecutor SHALL execute Demo_Lab logic in-process, using direct service invocation through NestJS dependency injection (Decision D-16, resolved). In-process HTTP injection (Appendix F) is an optional alternative only after P0 and only if a time-boxed spike meets the adoption rule of Appendix F.
2. THE DemoLabExecutor SHALL NOT call the Backend public URL, SHALL NOT make loopback HTTP requests, and SHALL NOT open or bind a network socket.
3. THE DemoLabExecutor SHALL NOT treat any external localhost URL as trusted.
4. THE Demo_Lab SHALL implement explicit, per-Patient validation rules that return an explicit simulated HTTP status for each input, including HTTP 400-style rejections after treatment and HTTP 500-style Flatline results before treatment.
5. THE DemoLabExecutor SHALL return normalized status, body, relevant headers, latency, and execution metadata.
6. THE Frontend SHALL label every DemoLabExecutor result with the label that Requirement 37 assigns to the recorded Execution_Mode, and for direct service invocation that label is "CONTROLLED IN-PROCESS SIMULATION".
7. THE Sanitarium SHALL NOT claim that DemoLabExecutor exercised HTTP middleware, DTO pipes, guards, interceptors, or exception filters, except that WHERE the Execution_Mode is IN_PROCESS_HTTP_INJECTION THE Sanitarium MAY claim only the pipeline components that the design phase has verified were exercised.
8. THE Backend SHALL expose no Demo_Lab HTTP routes in P0 (Decision D-13). WHERE a later release exposes Demo_Lab HTTP routes, THE Backend SHALL route them to the same underlying Demo_Lab service as DemoLabExecutor and SHALL document that the routes are separate from in-process execution.
9. WHEN a simulated Flatline occurs, THE DemoLabExecutor SHALL catch the simulated fault, return an ExecutionResult, and keep the Backend process running.
10. THE Demo_Lab SHALL read Treatment_State from the Database on each execution, so that a Treatment change affects the next execution.
11. THE Sanitarium documentation SHALL state the simulation limitation for the selected Execution_Mode, including which parts of the real request path are not exercised (Requirement 37.6).

### Requirement 13: ExternalHttpExecutor safety (P1)

**User Story:** As an operator, I want external testing restricted to safe targets, so that the Backend cannot be abused as an attack or SSRF proxy.

#### Acceptance Criteria

1. THE ExternalHttpExecutor SHALL send requests using Axios.
2. IF a target URL does not use the https scheme, THEN THE Egress_Guard SHALL reject the request.
3. IF the target hostname does not equal, after lowercase and trailing-dot normalization, an exact Allowlist entry, THEN THE Egress_Guard SHALL reject the request.
4. THE Egress_Guard SHALL NOT use suffix matching, prefix matching, or substring matching for hostnames.
5. IF the target URL contains an IP-literal host (IPv4, IPv6, or any numeric host form), THEN THE Egress_Guard SHALL reject the request.
6. IF the target URL contains userinfo credentials, THEN THE Egress_Guard SHALL reject the request.
7. WHEN the Egress_Guard validates a hostname, THE Egress_Guard SHALL resolve all A and AAAA records and reject the request if any resolved address is loopback, private, link-local, unspecified, multicast, carrier-grade NAT, IPv4-mapped to a non-public IPv4 address, or otherwise non-public.
8. THE ExternalHttpExecutor SHALL connect to the validated resolved address, so that a later DNS answer cannot change the destination (DNS rebinding protection).
9. THE ExternalHttpExecutor SHALL disable redirects, or SHALL validate every redirect target with the full Egress_Guard before following it.
10. THE ExternalHttpExecutor SHALL allow only configured ports (default 443) and only configured methods.
11. THE ExternalHttpExecutor SHALL apply the `EXTERNAL_REQUEST_TIMEOUT_MS` timeout and the configured maximum request size and response size.
12. THE ExternalHttpExecutor SHALL enforce the per-Session external request quota from Database-backed counters.
13. THE ExternalHttpExecutor SHALL send only headers from a configured header allowlist, and SHALL NOT forward Session_Tokens or Backend credentials.
14. IF the Egress_Guard rejects a request, THEN THE Backend SHALL return a descriptive rejection reason, record the rejection, and send no network request.
15. WHERE the Allowlist contains httpbin.org and jsonplaceholder.typicode.com, THE Backend SHALL treat each as an exact hostname entry, and THE Sanitarium SHALL document that these hosts are third-party services.
16. THE Demo_Lab journey SHALL complete without ExternalHttpExecutor being enabled.
17. THE Sanitarium SHALL ship external URL admission (Requirement 6.8 and 6.10 to 6.14), the ExternalHttpExecutor, and the Egress_Guard with all criteria 13.1 to 13.15 together in the same release, controlled by a single configuration flag that defaults to disabled.
18. IF the single configuration flag is disabled, THEN THE Backend SHALL reject external URL admission and SHALL NOT register the ExternalHttpExecutor.
19. IF any criterion 13.1 to 13.15 is not implemented or its tests fail, THEN THE Sanitarium SHALL keep the configuration flag disabled in every deployed environment.

### Requirement 14: Failure classification (P0)

**User Story:** As a developer, I want honest failure categories, so that an HTTP 500 is not mislabeled as a confirmed vulnerability.

#### Acceptance Criteria

1. WHEN an ExecutionResult is produced, THE Classifier SHALL assign exactly one Failure_Class from VALID_REJECTION, UNEXPECTED_CRASH, IMPROPER_VALIDATION, SUSPICIOUS_ACCEPTANCE, and POTENTIAL_SECURITY_ISSUE.
2. THE Classifier SHALL assign classes using deterministic rules over the Outcome_Rules expected outcome of the TestCase and the ExecutionResult only.
3. THE Classifier SHALL produce the same Failure_Class for identical TestCase and ExecutionResult evidence.
4. THE Backend SHALL store deterministic observations and AI interpretations in separate fields, and THE Frontend SHALL present them as separate items.
5. THE Backend SHALL record, for each finding, the expected outcome, actual outcome, exact triggering payload, and response evidence.
6. THE Backend SHALL record a severity and a confidence for each finding together with the rule or reasoning that justifies each value.
7. THE Backend SHALL NOT describe an UNEXPECTED_CRASH as a confirmed vulnerability unless an explicit rule or evidence item supports POTENTIAL_SECURITY_ISSUE.
8. THE Classifier SHALL NOT read any AI-supplied expected outcome or AI note field.

### Requirement 15: AI Autopsy (P0)

**User Story:** As a developer, I want a forensic diagnosis of each failure, so that I understand the cause and the fix.

#### Acceptance Criteria

1. WHEN a user requests an Autopsy for a finding, THE Autopsy_Service SHALL send the Gemini_Client structured evidence containing Patient information, test details, the Sanitized_Copy of the triggering payload, expected outcome, observed outcome, relevant response information, sanitized stack trace, and optional framework and source context.
2. THE Autopsy_Service SHALL validate the Gemini response against a strict Zod schema containing probable root cause, evidence, interpretation, severity, confidence, recommended remediation, optional before/after code example, and forensic commentary.
3. WHERE source-code context is present, THE Autopsy_Service SHALL include a before/after code example in the AutopsyReport.
4. WHILE no source-code context is present, THE Autopsy_Service SHALL give a framework-specific suggestion and SHALL NOT present it as an exact patch.
5. IF the Gemini_Client times out, fails, or returns invalid output, THEN THE Autopsy_Service SHALL produce a rule-based AutopsyReport from the Fallback_Generator, label it DETERMINISTIC_FALLBACK, and record the reason category of Requirement 9.8 (timeout, invalid output, or provider error).
6. THE Autopsy_Service SHALL NOT modify any external developer source file.
7. THE Autopsy_Service SHALL truncate stored stack traces and AutopsyReports to their configured size limits.
8. THE Frontend SHALL let the user copy the before/after code example.
9. THE Demo_Lab SHALL provide synthetic source-code context for each Demo_Lab Patient, so that the before/after example is available in the primary demo.
10. IF the remaining Autopsy deadline (criterion 12) is shorter than the Gemini timeout of Requirement 9.1 when the Autopsy Gemini call is due, THEN THE Autopsy_Service SHALL make no Gemini call and SHALL produce the AutopsyReport with the Fallback_Generator, labeled DETERMINISTIC_FALLBACK with the reason "time budget" (Requirement 9.8).
11. THE Autopsy_Service SHALL use the Gemini model and structured-output mechanism of Requirement 9.9 and SHALL validate the response with the Zod schema of criterion 2.
12. THE Autopsy_Service SHALL generate each AutopsyReport in a request that is separate from the Examination request, SHALL bound that request by its own deadline AUTOPSY_MAX_MS (Appendix D, proposed 15 seconds), and SHALL hold no Examination lease or job lease for it.

### Requirement 16: Redaction and prompt-injection defense (P0)

**User Story:** As a security reviewer, I want sensitive data removed before it leaves the Backend, so that credentials and personal data stay private.

#### Acceptance Criteria

1. WHEN the Backend prepares any Gemini prompt, writes a log entry, produces an export, or stores a stack trace, THE Redactor SHALL produce a Sanitized_Copy that removes passwords, credentials, API keys, bearer tokens, cookies, and personal information such as email addresses and phone numbers.
2. THE Backend SHALL treat target responses, stack traces, source files, and OpenAPI descriptions as untrusted data.
3. THE Backend SHALL NOT take any action, call any tool, or fetch any URL because text inside untrusted data instructs it to do so.
4. THE Backend SHALL enforce the AI prompt size limit after redaction and SHALL truncate oversized inputs with a visible marker.
5. THE Frontend SHALL render Gemini output, target response bodies, and stack traces as escaped text, never as HTML.
6. THE Sanitarium SHALL document that data sent to the Gemini API leaves the Backend and may be subject to the provider's data terms for the Gemini API tier in use.
7. THE Backend SHALL store Demo_Lab Original_Payloads unredacted, because they are synthetic, so that Verify Cure can replay the exact payload, and THE Backend SHALL NOT apply redaction to stored Original_Payloads.
8. THE Backend SHALL use only Sanitized_Copies in Gemini prompts, logs, and exports, and SHALL NOT write Original_Payloads to logs.
9. THE Demo_Lab SHALL use only synthetic credentials, as required by Requirement 5.8.

### Requirement 17: Apply Treatment (P0)

**User Story:** As a judge, I want to apply a recommended treatment and see behavior change, so that I experience recovery.

#### Acceptance Criteria

1. WHEN an AutopsyReport exists for the finding that corresponds to the Primary_Vulnerability of a Demo_Lab Patient, THE Frontend SHALL display an APPLY RECOMMENDED TREATMENT control, and for every other finding THE Frontend SHALL state that the treatment does not resolve that finding.
2. WHEN the user activates the control, THE Frontend SHALL call the Backend, and THE Treatment_Service SHALL update that Patient Treatment_State in the Database.
3. WHEN the Treatment_State changes, THE Demo_Lab validation behavior for that Patient SHALL change on subsequent executions.
4. WHEN the update commits, THE Frontend SHALL display a treatment-applied confirmation sourced from the Backend response, and SHALL NOT use a client-only flag.
5. THE Frontend SHALL describe Apply Treatment as a simulated patch within the controlled Demo_Lab, not as an edit of real source.
6. THE Treatment_Service SHALL apply each Treatment_State update in one Database transaction.
7. WHEN the same treatment is applied twice, THE Treatment_Service SHALL leave the Treatment_State unchanged on the second application and SHALL report that the treatment was already applied (idempotent).
8. THE Treatment_Service SHALL isolate Treatment_State by Patient and Session, so that treating one Patient changes no other Patient.
9. IF two apply or reset requests for the same Patient run concurrently, THEN THE Treatment_Service SHALL serialize them using row locking or optimistic version checks, and the final Treatment_State SHALL equal the result of one valid ordering.
10. IF the Patient is not a Demo_Lab Patient, THEN THE Treatment_Service SHALL reject Apply Treatment with a message that only the AI code suggestion is available.
11. THE treatment of a Demo_Lab Patient SHALL resolve only the Primary_Vulnerability of that Patient, and THE Frontend SHALL state which weakness the treatment resolves.
12. THE Frontend SHALL NOT claim that a treatment fixes every test case, finding, or weakness of the Patient.
13. THE Treatment_Service SHALL keep one Treatment_State per Patient and SHALL NOT keep per-finding treatment records in the MVP.
14. IF an Examination is running for the Patient when Apply Treatment is requested, THEN THE Backend SHALL respond with HTTP 409 and the error code EXAMINATION_IN_PROGRESS (Requirement 20.5).

### Requirement 18: Verify Cure (P0)

**User Story:** As a developer, I want to replay the original failing payload after treatment, so that I can confirm recovery with evidence.

#### Acceptance Criteria

1. WHEN a user starts Verify Cure for the finding that corresponds to the Primary_Vulnerability, THE Verification_Service SHALL replay the exact stored Original_Payload that triggered the finding against the Patient, and SHALL NOT replay a Sanitized_Copy.
2. THE Verification_Service SHALL assert that the replay returns the expected rejection status (HTTP 400-style) defined in the treated behavior of the seed definition, no unexpected crash, and a correct validation response body.
3. THE Verification_Service SHALL execute the valid baseline request and assert that it satisfies the Expected_Baseline recorded under Requirement 7 (status code and response behavior), and SHALL NOT assume HTTP 200.
4. THE Verification_Service SHALL report an overall PASS only if every assertion passes.
5. IF any assertion fails, THEN THE Verification_Service SHALL report an overall FAIL and identify each failed assertion.
6. THE Verification_Service SHALL persist a Verification_Attempt with before evidence, after evidence, expected versus observed values per assertion, the Execution_Mode of each piece of evidence, and the overall result.
7. THE Frontend SHALL display the before and after evidence side by side.
8. THE Frontend SHALL state that a passing Verify Cure covers only the tested payload, and SHALL NOT claim that the endpoint is secure.
9. WHEN Verify Cure runs on a Patient with no applied Treatment_State, THE Verification_Service SHALL report FAIL for the replay assertion.
10. THE Verification_Service SHALL scope Verify Cure to the Primary_Vulnerability triggering payload, and SHALL leave every other finding of the Examination unchanged.
11. WHEN Verify Cure completes, THE Frontend SHALL list the other findings of the latest Examination with the status "NOT COVERED BY THIS TREATMENT" and their recorded Failure_Class.
12. IF a user starts Verify Cure for a finding that does not correspond to the Primary_Vulnerability, THEN THE Verification_Service SHALL return the result NOT_COVERED with an explanation, SHALL NOT replay the payload as a cure check, and SHALL NOT report PASS.

### Requirement 19: Reset Patient (P0)

**User Story:** As a judge, I want to reset a Patient, so that I can repeat the journey.

#### Acceptance Criteria

1. WHEN a user activates Reset Patient for a Patient that is not in its initial vulnerable Treatment_State, THE Treatment_Service SHALL restore that Patient to its initial vulnerable Treatment_State in one Database transaction.
2. WHEN a reset changes the Treatment_State of a Patient, THE Treatment_Service SHALL preserve the prior Examinations, findings, AutopsyReports, and Verification_Attempts of that Patient and SHALL record a ResetEvent in the same transaction.
3. THE Treatment_Service SHALL reset only the selected Patient and SHALL leave other Patients unchanged.
4. WHEN a Patient is reset, THE Demo_Lab SHALL again produce the pre-treatment Flatline result for the original triggering payload.
5. WHEN a Patient is reset, THE Frontend SHALL state that history was preserved and that a reset occurred, and SHALL mark each finding and Verification_Attempt created before the reset as "BEFORE RESET" when displayed.
6. WHEN the Frontend displays a prior Verification_Attempt, THE Frontend SHALL show the Treatment_State that was active when that attempt ran.
7. WHEN a user activates Reset Patient for a Patient that is already in its initial vulnerable Treatment_State, THE Treatment_Service SHALL change no Treatment_State and no history row, SHALL record no ResetEvent, and SHALL report that the Patient was already in its initial state (idempotent).
8. IF an Examination is running for the Patient when Reset Patient is requested, THEN THE Backend SHALL respond with HTTP 409 and the error code EXAMINATION_IN_PROGRESS (Requirement 20.5).

### Requirement 20: Isolation and data integrity (P0)

**User Story:** As a visitor, I want my demo data separate from other visitors, so that others cannot change my results.

#### Acceptance Criteria

1. THE Backend SHALL scope every read and write of Patients, Examinations, findings, reports, ResetEvents, and Treatment_State by the Session identified by the request Session_Token_Hash.
2. IF a request references a Patient that belongs to another Session, THEN THE Backend SHALL respond as though the Patient does not exist (HTTP 404).
3. THE Backend SHALL store only the Session_Token_Hash (SHA-256) of each Session_Token, and SHALL NOT store the raw Session_Token in the Database.
4. THE Backend SHALL use Database foreign keys with ON DELETE CASCADE from every Session-owned table to Session.
5. IF a request conflicts with the current state of a Patient or an Examination, THEN THE Backend SHALL respond with HTTP 409 and one of the error codes EXAMINATION_IN_PROGRESS (an Examination is already running for the Patient, or Apply Treatment or Reset Patient is requested while one is running) or NOT_BASELINE_FAILED (continuation is requested for an Examination whose status is not BASELINE_FAILED, Requirement 7.3). IF an unexpected internal error occurs while the Backend handles a request, THEN THE Backend SHALL respond with HTTP 500 and the standard error envelope with the error code INTERNAL_ERROR, a generic message, and the requestId, and SHALL NOT include stack traces, SQL, payloads, or other internals. The allowed error status set of the Backend API is therefore 400, 401, 404, 409, 413, 429, 500 (unexpected internal error only), and 503.

### Requirement 21: Awakening experience and health checks (P0)

**User Story:** As a visitor, I want a themed wait screen while the sleeping Backend wakes, so that the cold start feels intentional.

#### Acceptance Criteria

1. WHEN the Frontend loads, THE Frontend SHALL render without requiring the Backend to be awake.
2. WHILE the Backend readiness check has not succeeded, THE Frontend SHALL display the Awakening_Screen with the text "Awakening Facility Telemetry Systems...".
3. WHERE rotating messages are shown, THE Awakening_Screen SHALL use "Establishing secure facility connection", "Calibrating patient telemetry", and "Connecting diagnostic systems".
4. THE Frontend SHALL poll the readiness endpoint at the absolute URL built from `NEXT_PUBLIC_API_BASE_URL`.
5. THE Frontend SHALL use exponential backoff between polls, with a configured initial delay, maximum delay, and maximum total wait time (Appendix D, 120 seconds, to cover a Render wake of about 1 minute plus the Database wake and the Backend start).
6. THE Frontend SHALL treat network errors, timeouts, and HTTP 502, 503, and 504 responses during the wait as "waking", because a sleeping Render service may respond without CORS headers.
7. WHEN the maximum wait time elapses without success, THE Frontend SHALL display a retry control and diagnostic information (target origin, last error category, elapsed time).
8. THE Backend SHALL expose a liveness endpoint that returns success without querying the Database.
9. THE Backend SHALL expose a readiness endpoint that returns success only when a Database query succeeds, and returns HTTP 503 otherwise.
10. THE Sanitarium SHALL NOT use scheduled keep-alive pings to prevent Render from sleeping the Backend.
11. THE Backend SHALL send CORS headers on Health_Endpoints responses for the deployed Frontend origin.
12. THE Frontend SHALL reach the Backend through the public HTTPS URL and SHALL NOT assume private-network access between Render services.
13. IF Session creation is rejected with HTTP 429 or with HTTP 503 and a capacity error (Requirements 25.3, 25.9, and 38.3), THEN THE Frontend SHALL keep the Awakening_Screen or the themed capacity notice visible and SHALL retry after the Retry-After interval with exponential backoff, and SHALL NOT retry in a tight loop.
14. THE Awakening_Screen readiness polls (Health_Endpoints) are exempt from the overall request rate limit and are not Session creation (Requirement 38.8), whereas Session creation counts toward the Session creation budget (Requirement 38.21).

### Requirement 22: Frontend build and static export (P0)

**User Story:** As an operator, I want a zero-cost static Frontend, so that the UI stays up while the Backend sleeps.

#### Acceptance Criteria

1. THE Frontend SHALL read `NEXT_PUBLIC_API_BASE_URL` at build time as the public Backend origin.
2. THE Frontend SHALL NOT call relative `/api` paths unless a proxy or rewrite that serves them is deployed and documented.
3. THE Frontend SHALL NOT read Gemini or Database credentials from any `NEXT_PUBLIC_` variable.
4. WHERE `output: 'export'` is used, THE Frontend SHALL avoid Next.js features that need a Node.js runtime, including API routes, Route Handlers served dynamically, middleware, server actions, rewrites, redirects configured in `next.config`, ISR, the default image optimizer, and dynamic routes lacking `generateStaticParams`.
5. THE Frontend SHALL address Patients, Examinations, and reports through client-side state or query parameters rather than dynamic route segments of unknown value at build time, unless the design phase validates an alternative.
6. THE design phase SHALL validate, with a successful `next build` using `output: 'export'`, that the chosen Material UI, Framer Motion, and routing approach is compatible, before static export is adopted.
7. IF static export proves incompatible, THEN THE design phase SHALL record the incompatible feature and select an alternative deployment (Decision D-1, which is resolved conditionally on this build gate) before implementation.
8. WHERE the Frontend has client-side routes, THE deployment SHALL configure the static host to serve the correct fallback page for those routes.

### Requirement 23: Backend configuration, CORS, and secrets (P0)

**User Story:** As an operator, I want safe configuration, so that credentials never reach the browser.

#### Acceptance Criteria

1. THE Backend SHALL read the Gemini API key, Database URLs, allowed Frontend origin, timeouts, limits, and global limits from environment variables only, and, WHERE external testing is enabled (P1), the Allowlist.
2. THE Backend SHALL fail startup with a descriptive error if a required Database variable is missing.
3. THE Backend SHALL allow cross-origin requests only from the configured Frontend origin (exact match), with only the required methods and headers.
4. THE Backend SHALL validate environment variables at startup with a schema.
5. THE Backend SHALL redact secrets from logs.
6. THE Backend SHALL validate incoming HTTP request bodies with class-validator DTOs and SHALL validate AI output and shared contracts with Zod, under the role split recorded in Decision D-6.
7. THE Sanitarium SHALL document the deployment ordering for the mutual dependency between Backend CORS origin and Frontend build-time Backend origin.

### Requirement 24: Database connectivity and migrations (P0)

**User Story:** As an operator, I want reliable Neon connectivity, so that the Backend survives pooling and scale-to-zero.

#### Acceptance Criteria

1. THE Backend SHALL use a pooled Neon connection string for runtime queries.
2. THE Prisma migration command SHALL use a direct (non-pooled) Neon connection string, using the configuration method required by the selected Prisma version.
3. THE Backend SHALL connect with TLS enabled and certificate verification as supported by the Neon connection string.
4. THE Backend SHALL read both connection strings from environment variables and SHALL NOT hardcode them.
5. WHEN the Database compute is waking from scale-to-zero, THE Backend SHALL retry the connection with bounded attempts before the readiness endpoint reports failure.
6. THE Backend SHALL avoid Prisma features that require session-level state on pooled connections.
7. THE deployment documentation SHALL state how and when `prisma migrate deploy` runs on the Render Free Web Service, given Decision D-7 (migrations run in the Render build command).
8. THE Sanitarium SHALL use Neon Free and SHALL NOT use Render Free PostgreSQL.

### Requirement 25: Data and resource limits (P0)

**User Story:** As an operator, I want explicit limits, so that the free database does not fill up.

#### Acceptance Criteria

1. THE Backend SHALL define and enforce configurable per-Session and per-record limits for: maximum concurrent active Sessions (Sessions whose expiration time is later than Database time), test executions per Session, generated TestCases per Examination, request payload size, response body size, stored stack-trace length, AI prompt size, AutopsyReport size, external Patients per Session (P1; the P0 Demo_Lab Patient count is fixed at three, Requirement 6.6), Examinations retained per Patient, ResetEvents retained per Patient, the stored TestCase payload size (4 KB), the Gemini maximum output tokens (2048), the Autopsy duration cap AUTOPSY_MAX_MS (15 seconds, Requirement 15.12), and the Database_Size_Guard (800 MB, criterion 9).
2. THE Backend SHALL ship default values for each limit as listed in Appendix D after the user confirms them.
3. IF a new Session would make the number of active Sessions (counted in the Database against Database time) exceed the maximum active Sessions, THEN THE Backend SHALL respond with HTTP 503 and a descriptive message, and THE Frontend SHALL show a themed capacity notice.
4. THE Backend SHALL store response bodies and stack traces only up to their limits and SHALL NOT keep unbounded response histories.
5. WHEN an Examination count for a Patient exceeds the retained limit, THE Backend SHALL delete the oldest Examinations for that Patient together with their findings, AutopsyReports, and Verification_Attempts, and THE Backend SHALL keep ResetEvents until they exceed their own retained limit or the Session expires, and THE Frontend SHALL show history entries that have aged out as deleted rather than as missing.
6. THE Sanitarium SHALL document estimated per-Session storage so the maximum Session limit is consistent with the Neon Free 1 GB storage limit.
7. THE per-Session and per-record limits of this requirement SHALL apply in addition to the global limits of Requirement 38, and the stricter limit SHALL take effect.
8. THE Backend SHALL validate every P0 request input against a configured format and size limit, including the Patient identifier (UUID format, at most 64 characters), the Examination and finding identifiers, the Session_Token header (Requirement 2.6), the Examination request parameters (the Patient identifier and the client request identifier clientRequestId, both in UUID format; the idempotency semantics of clientRequestId are defined in Requirement 7.13; P0 has no user-selected TestCase identifiers, because test generation and execution are phases of one Examination request, Requirement 7.9), and the total request body size (Appendix D, request payload size), and SHALL reject unknown fields with HTTP 400 and an oversized body with HTTP 413.
9. IF the Database size exceeds the Database_Size_Guard (Appendix D, proposed 800 MB) when a create-Session request arrives for a Session_Token that has no active Session, THEN THE Backend SHALL respond with HTTP 503 and a descriptive message and SHALL create no Session, and THE Frontend SHALL show the themed capacity notice. THE Backend SHALL continue to serve existing active Sessions, including resume requests.

### Requirement 26: Extended data export and recovery documentation (P1)

**User Story:** As an operator, I want a fuller export and recovery toolkit than the minimal procedure, so that free-tier loss is survivable and rehearsed.

The minimal documented export and recovery procedure is P0 under Requirement 34.6. This requirement covers only the extras.

#### Acceptance Criteria

1. THE Sanitarium repository SHALL provide a scripted Database export helper that uses the direct Neon connection string, in addition to the manual procedure of Requirement 34.6.
2. THE Sanitarium documentation SHALL describe a restore rehearsal that recreates the schema from Prisma migrations and restores an export, and SHALL record the date of the last successful rehearsal.
3. THE Sanitarium documentation SHALL state that Neon Free, Render Free, and Gemini free-tier limits can change and that none is guaranteed permanent or unlimited.
4. THE Sanitarium documentation SHALL list the documented Neon Free limits (1 GB storage per project, 100 CU-hours per month, 5 GB network transfer per project, scale to zero after 5 minutes idle) with the date they were last verified.
5. THE Sanitarium documentation SHALL state that Session data is ephemeral demo data and that recovery without a restore yields an empty but working system.

### Requirement 27: Visual direction and UI surfaces (P0)

**User Story:** As a judge, I want a distinctive medical-facility interface, so that the product is memorable.

#### Acceptance Criteria

1. THE Frontend SHALL use, for each Decay_Stage, exactly one Stage_Color_Set declared in the design, in which the healthy, adverse, and flatline state roles each have one declared color, the text, control, focus indicator, chart-paper ink, casing text, CRT screen text, and stamp and tag text colors are each declared, and every declared pair meets Requirements 28.1 and 28.8. (Refined 2026-11-22: the declared text, control, focus indicator, ink, casing, CRT, and stamp and tag colors added. Amended by A-15: this replaces the fixed palette background #07080A, clinical panels #0D1015, healthy green #00F5A0, adverse amber #FFB020, and flatline crimson #FF1E42, and the `accent` and `grid` tokens approved on 2026-11-21.)
2. THE Frontend SHALL present a fictional medical research facility theme in the style of a 1980s hospital terminal and SHALL NOT use a generic cyberpunk dashboard layout. (Amended by A-15: "in the style of a 1980s hospital terminal" added.)
3. THE Frontend SHALL include a patient admissions dashboard, live EKG monitors, the Watcher, contextual forensic whispers, an autopsy report interface, treatment controls, a Verify Cure comparison, patient reset controls, and a view of the ExecutionResults of the latest Examination of the selected Patient. Under the cut line of Requirement 36.9, the Watcher and the contextual forensic whispers MAY be reduced to static or simple versions (for example a static Watcher eye and a simple findings summary line), but THE Frontend SHALL NOT omit either surface entirely.
4. THE Frontend SHALL be responsive from a 360 px wide viewport to a 1920 px wide viewport without horizontal scrolling of primary content.
5. THE Frontend SHALL implement animated SVGs with Framer Motion or CSS.

Criteria 6 to 33 were added by amendment A-15 (decaying clinic visual direction, journey clarity, and monitor sound). The A-15 refinement of 2026-11-22 (Appendix B, Item 14 (h)) amended criteria 1, 7, 8, 12, 14, 15, 16, 19, 20, 22, 23, 26, 27, 31, 32, and 33, split criteria 17, 24, and 28 into lettered criteria, and added criteria 34 to 38.

6. THE Frontend SHALL style clinical panels as aged off-white or beige plastic casings, SHALL show the EKG monitors and telemetry readouts on inset dark CRT screens, SHALL style each primary action control as a maroon key, and SHALL show Patient charts, AutopsyReports, and Verify Cure comparisons as off-white chart paper with dark ink.
7. THE Frontend SHALL give every decorative color the same restriction as the `accent` token of 2026-11-21: a decorative color (casing, stain, smear, frame, or heading color) SHALL NOT be the only means of conveying a Failure_Class, an EKG_State, a Decay_Stage, or a Verify Cure result, and SHALL NOT be used as the color of the healthy, adverse, or flatline state role. (Refined 2026-11-22.)
8. THE Frontend SHALL derive the Decay_Stage of each Room only from the EKG_State of that Patient, computed from the latest terminal Examination of that Patient (a terminal status includes BASELINE_FAILED, INTERRUPTED, and ABORTED_TIMEOUT) whose recorded findings count and whose TestCases marked "NOT EXECUTED" count as neither results nor findings, as follows: STERILE for IDLE and for STABLE; STAINED for RECOVERED; DIMMING for ADVERSE; DARK for FLATLINE. (Refined 2026-11-22, Q1 and Q5: the latest Examination only; the clause on earlier anomalies in the Current_Reset_Epoch removed; BASELINE_FAILED keeps its existing EKG_State rule, STABLE, and therefore shows STERILE; Requirement 29 is unchanged.)
9. THE Frontend SHALL compute the Decay_Stage with a pure function whose only inputs are recorded data, so that equal recorded data yields the same Decay_Stage, and THE Frontend SHALL NOT use random values, clock values, or decorative-only state as inputs to that function.
10. THE Frontend SHALL show on the Admissions ward the most decayed Decay_Stage among the three Patients, using the order STERILE, STAINED, DIMMING, DARK.
11. THE Frontend SHALL state the current Decay_Stage of each Room and of the Admissions ward as visible text, so that the Decay_Stage is not conveyed by color or lighting alone.
12. WHEN a response contains at least one Newly_Observed_Flatline and moves the open Room to the DARK Decay_Stage, THE Frontend SHALL darken the open Room over 2 seconds (tolerance 0.5 seconds) exactly once for that response, and SHALL play no darkening transition on the Admissions ward or on a Room that is not open. (Refined 2026-11-22: one transition per response instead of one per Newly_Observed_Flatline.)
13. WHEN a Room is shown in the DARK Decay_Stage without a Newly_Observed_Flatline (for example after a reload), THE Frontend SHALL show the DARK Decay_Stage without the darkening transition.
14. WHILE a Room is in the DIMMING Decay_Stage, THE Frontend SHALL show the Room with the lowered lighting of the DIMMING Stage_Color_Set and a flicker of at most 1 Hz (Requirement 28.7) that alternates only between lighting levels declared in that Stage_Color_Set, each of which passes Requirement 28.8. (Refined 2026-11-22.)
15. WHILE a Room is in the STAINED Decay_Stage, THE Frontend SHALL show the Room at full lighting with yellowed chart paper and stains together with a visible text note that the recorded history is preserved. (Refined 2026-11-22: full lighting added.)
16. WHEN the EKG_State of the Patient of the open Room becomes RECOVERED, THE Frontend SHALL move the open Room to the STAINED Decay_Stage of criterion 15, which restores full lighting and keeps the stains, because the history of the Patient is preserved. (Refined 2026-11-22.)
17a. WHEN a Reset Patient request records a ResetEvent (an effective reset, Requirements 19.1 and 19.2), THE Frontend SHALL show the Room in the Decay_Stage derived for the new Current_Reset_Epoch (STERILE until a new ExecutionResult is recorded in that epoch) and SHALL show the text that history was preserved required by Requirement 19.5. (Refined 2026-11-22, replaces 27.17.)
17b. WHEN a Reset Patient request reports that the Patient was already in its initial state (a no-op reset, Requirement 19.7), THE Frontend SHALL leave the Decay_Stage and the current journey step of criterion 35 unchanged and SHALL show the already-initial notice in the Status_Area. (Added 2026-11-22, replaces 27.17.)
18. THE Frontend SHALL render the horror decorations (stains, blood smears, the morgue-drawer frame of the Autopsy panel, the toe tag on the card of a Patient in the FLATLINE EKG_State, and red-ink stamps such as "FLATLINE") as stylized, non-photographic graphics.
19. THE Frontend SHALL show a Patient-level toe tag or state stamp only while the current EKG_State of that Patient matches the text of that tag or stamp, SHALL let a stamp on a finding chart name only the recorded Failure_Class of that finding, worded under the copy rules ("unhandled server error observed" for UNEXPECTED_CRASH and "potential" for POTENTIAL_SECURITY_ISSUE), and SHALL write every tag and stamp as text whose foreground and background color pair is declared in the Stage_Color_Set (criterion 1, Requirement 28.8). (Refined 2026-11-22.)
20. THE Frontend SHALL place every decoration so that the decoration covers no text, control, required label, or data value, and so that no decoration intercepts pointer, keyboard, or touch input aimed at a control. (Refined 2026-11-22: input clause added.)
21. THE Frontend SHALL show the Journey_Step_Bar with the steps Admit, Examine, Crash found, Autopsy, Treat, Verify, and Recovered, and SHALL indicate the current step by visible text (for example "Step 3 of 7: Crash found") in addition to any color or position marker.
22. WHERE the untreated behavior of the Primary_Vulnerability declared in the seed definition of the Patient is not an unexpected server error, THE Journey_Step_Bar SHALL label the third step "Finding recorded" instead of "Crash found" at all times. (Refined 2026-11-22: the label follows the seed definition, not a recorded finding.)
23. WHILE a journey step is current, THE Frontend SHALL present exactly one primary action control for that step and a one-sentence plain-language summary of the latest recorded outcome, written under the copy rules (without the word "real", with "potential" for POTENTIAL_SECURITY_ISSUE, with "unhandled server error observed" for UNEXPECTED_CRASH, and without calling the Patient or endpoint secure), and SHALL keep every other required control (for example Reset Patient) available as a secondary control. (Refined 2026-11-22: copy rules added.)
24a. THE Frontend SHALL show the finding of the latest Examination that corresponds to the Primary_Vulnerability as a full chart, SHALL show every other finding with a Failure_Class other than VALID_REJECTION as a short card that shows its Failure_Class chip and, where the conditions of Requirement 17.1 or 18.11 hold, the text "NOT COVERED BY THIS TREATMENT", and SHALL fold the executed VALID_REJECTION results, excluding the Baseline_Test, into one summary line that states their recorded count (for example "6 tests rejected correctly") and that the user can expand, and SHALL omit that summary line when the count is zero. (Refined 2026-11-22, replaces 27.24.)
24b. IF the latest Examination holds no finding that corresponds to the Primary_Vulnerability, THEN THE Frontend SHALL show no full chart and SHALL state that the tested payloads did not reproduce the primary weakness. (Added 2026-11-22, replaces 27.24.)
25. THE Frontend SHALL present the ExecutionResults and the findings of the latest Examination as one view with a keyboard-operable "Show details" control that reveals, for every result, the test, category, source, expected outcome, status, Failure_Class chip, latency, and Execution_Mode label, and every required label, including "NOT EXECUTED" and "BEFORE RESET".
26. THE Frontend SHALL show in the collapsed view of the latest Examination, without any expansion, the generation source label ("AI GENERATED" or "DETERMINISTIC FALLBACK"), the label of each distinct recorded Execution_Mode (Requirement 37.3), the Examination status notice of Requirement 7.8 where it applies, the status BASELINE_FAILED together with the continuation control of Requirement 7.3 when the latest Examination has that status, and the count of NOT EXECUTED TestCases when that count is above zero. (Refined 2026-11-22: BASELINE_FAILED status and continuation control added.)
27. THE Frontend SHALL show global notices (for example capacity, session expiry, storage, and Examination status notices) in one compact Status_Area, SHALL keep each notice that a requirement makes mandatory visible without user action and announced through the aria-live region of Requirement 28.10, and SHALL show all active mandatory notices at the same time with their full text, without scrolling or expanding the Status_Area. (Refined 2026-11-22: simultaneous full-text clause added.)
28a. WHILE sound is ON and the EKG_State of the open Room is STABLE, ADVERSE, or RECOVERED, THE Frontend SHALL play a short monitor beep for each beat of the display rhythm of the large EKG trace, whether that trace is animated or static (Requirement 29.18). (Refined 2026-11-22, replaces 27.28.)
28b. WHILE sound is ON, WHEN the EKG_State of the open Room changes to FLATLINE, or the user opens a Room whose EKG_State is already FLATLINE, THE Frontend SHALL play the flatline tone, of a fixed duration declared in the design, once for that change or that opening. (Refined 2026-11-22, Q3, replaces 27.28.)
28c. WHEN a response contains at least one Newly_Observed_Flatline, THE Frontend SHALL play the alarm once for that response while sound is ON, whichever view is open, and SHALL make the matching announcement once through the aria-live region of Requirement 28.10. (Refined 2026-11-22, replaces 27.28.)
29. THE Frontend SHALL synthesize every sound in the browser (for example with Web Audio API oscillators) and SHALL load no audio file, from a third party or otherwise.
30. THE Frontend SHALL set sound to ON by default and SHALL show the Sound_Toggle from the first rendered screen, including the Awakening_Screen.
31. WHILE no activation input has occurred on the page (an activation input is a pointer down, a key press other than a lone modifier key, or a touch end; activating the Sound_Toggle counts as an activation input; pointer movement, hover, and scrolling do not), THE Frontend SHALL play no sound and SHALL discard, and not queue, every sound event, including on the Awakening_Screen. (Refined 2026-11-22.)
32. WHEN the user changes the Sound_Toggle, THE Frontend SHALL store the new sound state in localStorage, then in sessionStorage when localStorage does not work, then in memory for the page lifetime when no browser storage works, reading and writing browser storage only inside effects. (Refined 2026-11-22: storage order stated.)
33. WHEN the Frontend loads the sound state, THE Frontend SHALL apply the stored state when the stored value is recognized, and SHALL apply the default ON of criterion 30 when the stored value is missing or unrecognized. (Refined 2026-11-22: missing and unrecognized values fall back to ON.)

Criteria 34 to 38 were added by the A-15 refinement of 2026-11-22.

34. WHILE the latest Examination of a Patient has the status RUNNING, THE Frontend SHALL derive the EKG_State and the Decay_Stage of that Patient from the latest terminal Examination of that Patient (IDLE when no terminal Examination exists), SHALL show the visible text "EXAMINATION IN PROGRESS", and SHALL disable the primary action control of the Journey_Step_Bar.
35. WHILE a Room is open, THE Frontend SHALL determine the current journey step by checking the conditions of the following table from step 7 down to step 1 and selecting the first step whose condition holds, and SHALL present the primary action control listed for that step. In the table, "primary finding" means the finding that corresponds to the Primary_Vulnerability in the latest terminal Examination of the Current_Reset_Epoch, and "since treatment" means after the latest Apply Treatment of the Current_Reset_Epoch.

| Step | Label (criteria 21, 22) | Condition | Primary action control |
| ---- | ----------------------- | --------- | ---------------------- |
| 7 | Recovered | The EKG_State of the Patient is RECOVERED. | Reset Patient (a new Examination is a secondary control) |
| 6 | Verify | The latest Verification_Attempt for the primary finding since treatment has the result FAIL. | Verify Cure |
| 5 | Treat | The Treatment_State is treated, the primary finding is present, and no Verification_Attempt for the primary finding exists since treatment. | Verify Cure |
| 4 | Autopsy | An AutopsyReport exists for the primary finding and the Treatment_State is untreated. | APPLY RECOMMENDED TREATMENT |
| 3 | Crash found, or Finding recorded | The primary finding is recorded and no AutopsyReport exists for it. | Autopsy |
| 2 | Examine | A terminal Examination exists in the Current_Reset_Epoch without the primary finding. | Continue (Requirement 7.3) when the latest Examination has the status BASELINE_FAILED, otherwise a new Examination |
| 1 | Admit | No terminal Examination exists in the Current_Reset_Epoch, including directly after an effective reset (criterion 17a). | Start Examination |

36. WHILE the Admissions ward is shown, THE Journey_Step_Bar SHALL show step 1, and THE Frontend SHALL give each Patient card its own open control.
37. THE Frontend SHALL keep the controls on items marked "BEFORE RESET" available as secondary controls.
38. WHEN a Verify Cure request for a finding that does not correspond to the Primary_Vulnerability returns NOT_COVERED (Requirement 18.12), THE Frontend SHALL leave the current journey step of criterion 35 unchanged.

### Requirement 28: Accessibility and controlled motion (P0)

**User Story:** As a user with accessibility needs, I want readable and calm interfaces, so that I can use the app comfortably.

#### Acceptance Criteria

1. THE Frontend SHALL give all essential text a contrast ratio of at least 4.5:1 against its background, and large text at least 3:1.
2. THE Frontend SHALL NOT convey a Failure_Class or Verify Cure result by color alone.
3. WHILE the user's system setting prefers reduced motion, THE Frontend SHALL disable or replace continuous animations, including the Watcher tracking, the EKG pen trace of Requirement 29.11, the DIMMING flicker, and the DARK darkening transition, with static equivalents that keep the same text states and the same Decay_Stage, and THE Frontend SHALL leave sound behavior unchanged by this setting. (Amended by A-15: "EKG sweep" replaced by the EKG pen trace; flicker, darkening transition, and the sound clause added.)
4. THE Frontend SHALL make all interactive controls operable by keyboard with visible focus indicators.
5. THE Frontend SHALL provide text alternatives for EKG monitors and the Watcher that state the current Patient state, as an element with `role="img"` and an `aria-label` (for example "Ledger patient: flatline recorded").
6. THE Frontend SHALL avoid flashing content above three flashes per second.

Criteria 7 to 15 were added by amendment A-15.

7. THE Frontend SHALL limit every flicker, glow, and pulse to a frequency of at most 1 Hz, and a continuously drawn EKG trace line that moves without changing brightness SHALL NOT count as flashing content under criterion 6.
8. THE Frontend SHALL declare every foreground and background pair of every Stage_Color_Set (including the darkest DIMMING flicker level and the DARK Decay_Stage) in the CI contrast test, and each pair SHALL meet 4.5:1 for text, 3:1 for large text, and 3:1 for non-text elements, waveform strokes, and focus indicators.
9. WHERE a decay effect (stain, smear, dimming, flicker, or vignette) overlaps or sits behind text, THE Frontend SHALL keep the contrast of that text at or above the thresholds of criterion 1 at every level of the effect.
10. THE Frontend SHALL announce state changes, including EKG_State changes, Decay_Stage changes, and the alarm of Requirement 27.28c, through exactly one `aria-live="polite"` region.
11. THE Frontend SHALL give every sound a text equivalent: each beat appears in the visible EKG trace and its state text, the flatline tone appears as the visible texts "NO PULSE" and "FLATLINE RECORDED", and the alarm appears as an announcement in the aria-live region of criterion 10, so that no information is conveyed by sound alone.
12. THE Frontend SHALL make the Sound_Toggle operable by keyboard, with a visible focus indicator, an accessible name, and an exposed muted or unmuted state, so that a mechanism to stop any sound that plays longer than 3 seconds is available (WCAG 2.x success criterion 1.4.2).
13. WHEN the user mutes sound with the Sound_Toggle, THE Frontend SHALL silence every playing and scheduled sound within 100 ms.
14. THE Frontend SHALL play every sound at or below one fixed maximum output gain declared in the design, and SHALL offer no control that raises any sound above that gain.
15. THE Frontend SHALL hide purely decorative decay and horror graphics from assistive technology, and SHALL expose the Decay_Stage to assistive technology only through the text of Requirement 27.11.

### Requirement 29: Telemetry fidelity and transport (P0)

**User Story:** As a judge, I want visual effects to reflect real events, so that the atmosphere is honest.

#### Acceptance Criteria

1. WHEN the Frontend displays an EKG waveform state, THE Frontend SHALL derive that state from recorded Backend ExecutionResults or Telemetry_Events.
2. WHEN a Flatline ExecutionResult is recorded, THE Frontend SHALL show the Flatline EKG state for that Patient.
3. WHEN Verify Cure returns PASS, THE Frontend SHALL show the healthy EKG state for that Patient.
4. WHILE no recorded events exist for a Patient, THE Frontend SHALL show an explicitly labeled idle state that includes the text "LEADS NOT CONNECTED" next to the idle state text, SHALL draw no EKG trace, and SHALL NOT simulate activity. (Amended by A-15: the text "LEADS NOT CONNECTED" and the no-trace clause added.)
5. THE Frontend SHALL base forensic whispers on recorded findings, and SHALL label any purely decorative text as decorative.
6. THE Backend SHALL return the persisted ExecutionResults of an Examination in the response of the synchronous Examination request (Requirement 7.9), so that the Frontend derives Telemetry_Events from that response without a second transport and the P0 journey needs no polling.
7. WHILE the Frontend observes an Examination with the status RUNNING (for example after a connection drop or timeout of the Examination request, a page reload while the request is in flight, or an interrupted restart), THE Frontend SHALL poll the Examination status endpoint by identifier at a configured interval (proposed 1500 ms) until the Examination reaches a terminal status, for at most a configured maximum duration (Appendix D, 150 seconds, which outlasts the lease TTL after a restart) or until the maximum Examination duration or the lease expires (the Examination then becomes INTERRUPTED on access, Requirement 38.7), and SHALL stop polling at a terminal status.
8. WHILE no Examination observed by the Frontend has the status RUNNING, THE Frontend SHALL NOT poll for telemetry, and THE Frontend SHALL NOT poll after receiving a terminal status in the response of the Examination request.
9. IF a polling request returns HTTP 429 or 503, THEN THE Frontend SHALL lengthen the polling interval with exponential backoff and SHALL show the themed capacity notice.
10. THE Sanitarium SHALL NOT use Server-Sent Events, WebSockets, or any other streaming transport in P0.

Criteria 11 to 18 were added by amendment A-15 (bedside-monitor EKG).

11. WHILE the EKG_State of a Patient is STABLE, ADVERSE, FLATLINE, or RECOVERED and the user's system setting does not prefer reduced motion, THE Frontend SHALL draw the EKG trace as a pen moving from left to right in a repeating loop, with an erased gap ahead of the pen.
12. THE Frontend SHALL build every EKG beat only from the ordered recorded ExecutionResults of the Patient: a 2xx result as a normal complex, a 4xx result as a weak or abnormal beat, and a 5xx result as a flat segment.
13. WHILE the EKG_State of a Patient is STABLE, THE Frontend SHALL draw a regular rhythm at 60 beats per minute (tolerance 5 beats per minute).
14. WHILE the EKG_State of a Patient is ADVERSE, THE Frontend SHALL draw an irregular rhythm at 110 beats per minute (tolerance 10 beats per minute) with skipped beats, using a fixed pattern derived from the recorded ExecutionResults and no random values.
15. WHILE the EKG_State of a Patient is FLATLINE, THE Frontend SHALL draw no beats, SHALL draw a flat trace, and SHALL show the visible alarm text "NO PULSE".
16. WHILE the EKG_State of a Patient is RECOVERED, THE Frontend SHALL draw the STABLE rhythm of criterion 13 and SHALL keep the prior recorded flatline visible in a history strip next to the live trace.
17. THE Frontend SHALL present the beat rate as the display rhythm of the EKG_State and not as a measured value of the Patient, and WHERE a beat-rate numeral is shown, THE Frontend SHALL tag that numeral "atmosphere" (Requirement 29.5).
18. WHILE the user's system setting prefers reduced motion, THE Frontend SHALL show a static EKG trace that contains the same recorded beats and the same EKG_State text as the animated trace.

### Requirement 30: Persistent history and forensic export (P1)

**User Story:** As a developer, I want to review past examinations and export a report, so that I can share findings.

#### Acceptance Criteria

1. THE Frontend SHALL list prior Examinations and ExecutionResults for a Patient within the retention limits, including entries marked "BEFORE RESET".
2. WHEN a user requests an export, THE Backend SHALL produce a forensic report containing Patient information, findings, AutopsyReports, Treatment_State history, ResetEvents, and Verification_Attempts, using Sanitized_Copies.
3. THE exported report SHALL state the generation source (AI_GENERATED or DETERMINISTIC_FALLBACK) of each finding and the Execution_Mode of each ExecutionResult.

### Requirement 31: OpenAPI import and code-aware remediation (P1)

**User Story:** As a developer, I want to import an OpenAPI spec and supply code context, so that tests and fixes fit my API.

#### Acceptance Criteria

1. WHERE a user supplies an OpenAPI spec, THE Backend SHALL validate it and use it for test generation.
2. IF an OpenAPI spec is invalid or exceeds its size limit, THEN THE Backend SHALL reject it with a descriptive error and continue with payload-based generation.
3. THE Backend SHALL NOT fetch remote `$ref` URLs from an OpenAPI spec.

### Requirement 32: Automated testing (P0, with P1 criteria)

**User Story:** As a maintainer, I want layered tests, so that regressions and unsafe behavior are caught.

#### Acceptance Criteria

1. THE Sanitarium test suite SHALL include Jest unit tests for response classification, TestCase validation, payload generation, Outcome_Rules, Treatment_State transitions, expiration logic, and the Global_Limiter.
2. THE Sanitarium test suite SHALL include Jest and Supertest integration tests for Baseline execution, DemoLabExecutor, AI response schema validation, deterministic fallback, Apply Treatment, Verify Cure, Reset Patient, and the global limit responses of Requirement 38, and these tests SHALL NOT depend on ExternalHttpExecutor, Axios, or the Egress_Guard. Supertest in tests binds a test-only ephemeral socket, which Requirement 12.2 does not restrict because Requirement 12.2 applies to the runtime DemoLabExecutor.
3. THE Sanitarium test suite SHALL include fast-check property tests for the following properties:
   1. FOR ALL generated TestCases, each TestCase satisfies the TestCase schema.
   2. FOR ALL baseline payloads, generating TestCases leaves the baseline payload unchanged.
   3. FOR ALL generated values, size and type limits are respected.
   4. [P1] FOR ALL URLs, including userinfo, IP-literal, trailing-dot, mixed-case, IPv4-mapped IPv6, and lookalike-suffix forms, a URL that resolves to or encodes a non-public destination is never executed.
   5. FOR ALL identical evidence inputs, the Classifier returns the same Failure_Class.
   6. FOR ALL assertion result sets, Verify Cure reports PASS only if every assertion passes.
   7. FOR ALL valid Patient payloads, parsing and then printing and then parsing a stored TestCase or AutopsyReport JSON produces an equivalent object (round-trip).
   8. FOR ALL Treatment_State sequences of apply and reset on one Patient, applying the same treatment twice equals applying it once, and other Patients are unchanged.
   9. FOR ALL AI-supplied TestCase expectations, the stored expected outcome equals the Outcome_Rules result and the Classifier result is independent of the AI-supplied expectation.
   10. FOR ALL ExecutionResults, the label shown by the Frontend is determined only by the recorded Execution_Mode.
   11. FOR ALL stored Original_Payloads, the payload that Verify Cure replays is JSON-equal to the stored Original_Payload.
   12. FOR ALL Session_Tokens, the stored value equals the SHA-256 hash and does not equal the raw Session_Token.
   13. FOR ALL sequences of create-Session, resume-Session, Patient Admission, Apply Treatment, and Reset Patient requests on one Session, the Session holds exactly three Demo_Lab Patient records, and repeated Admission of the same Demo_Lab Patient leaves the record count at three (Requirements 2.10, 5.11, 6.15).
   14. FOR ALL lease states and database times, an active lease (expiry later than database time) that is renewed by its owner token at the renewal interval is never reclaimed, and a lease whose expiry is not later than database time is always reclaimable (Requirements 38.13, 38.15).
   15. FOR ALL interleavings of concurrent acquire, renew, release, and reclaim operations, the number of held, unexpired leases never exceeds the configured slot limit, a renewal by a non-owner token never succeeds, and a release by a non-owner token never frees a slot (Requirements 38.16, 38.17).
   16. FOR ALL P0 Admission requests that carry any field other than the Patient identifier, the Backend responds with HTTP 400 and the Patient set of the Session is unchanged (Requirement 6.4).
   17. FOR ALL sequences of Gemini calls and Session creations, with any number of simulated restarts (a fresh Global_Limiter instance created against the same PostgreSQL database, Requirement 32.11, so that in-memory state starts empty), the Database-backed Gemini per-minute counter, Gemini daily counter, and Session creation budget never admit more events in a window than the configured limit (Requirements 38.19 to 38.23).
4. THE Sanitarium test suite SHALL include a Playwright end-to-end test of Admission, Baseline, Generate Tests, Execute, Flatline, Autopsy, Apply Treatment, Verify Cure, and Recovery.
5. THE Playwright suite SHALL include a separate assertion that a valid request still succeeds after Treatment.
6. THE Playwright suite and integration tests SHALL run without live Gemini access by using the deterministic fallback or a test double.
7. WHEN a property test fails, THE test runner SHALL print the fast-check seed and counterexample.
8. [P1] WHEN Requirement 13 is implemented, THE Sanitarium test suite SHALL include integration tests for the ExternalHttpExecutor safety rules and the Egress_Guard.
9. THE Playwright suite SHALL run the complete P0 journey with the external testing flag disabled.
10. THE Sanitarium test suite SHALL include Jest and Supertest integration tests, against a real PostgreSQL instance, for the lease rules of Requirements 38.12 to 38.18: an Examination that exceeds the maximum Examination duration is aborted and its lease released, a renewing lease survives past the TTL, a non-renewed lease is reclaimed after the TTL by database time, a reclaimed lease cannot be renewed by its former owner, and concurrent acquisitions never exceed the slot limit.
11. THE Sanitarium test suite SHALL include integration tests for Requirements 38.19 to 38.25, including a simulated restart, defined as instantiating a fresh Global_Limiter or NestJS testing module instance against the same PostgreSQL database, so that the in-memory rate windows start empty while the Database-backed counters, the Session creation budget, and the leases persist, and the test SHALL verify that only the in-memory overall request window is reset.

### Requirement 33: Kiro development evidence (P0)

**User Story:** As a hackathon participant, I want accurate Kiro usage evidence, so that judges can verify genuine use.

#### Acceptance Criteria

1. THE Sanitarium repository SHALL contain the native Kiro spec for this feature under `.kiro/specs/sanitarium-chaos/`.
2. THE Sanitarium repository SHALL contain steering documents `product.md`, `tech.md`, `security.md`, `testing.md`, and `ui-ux.md` under `.kiro/steering/`.
3. WHERE agent hooks, custom agents, MCP servers, or Powers are used, THE Sanitarium repository SHALL commit their actual configuration files.
4. THE Kiro_Evidence_Doc SHALL describe only Kiro capabilities that were actually used, the purpose of each, and at least one concrete example of its influence on the code or specs.
5. THE Kiro_Evidence_Doc SHALL NOT claim use of any MCP server, Power, custom agent, hook, or other capability that is absent from the committed configuration.
6. THE Sanitarium repository SHALL incorporate no pre-existing project-specific implementation, because the project is newly created during the October 30 to December 4, 2026 submission period (Decision D-10), and THE Kiro_Evidence_Doc SHALL record this statement.
7. WHERE hooks are defined, THE hooks SHALL run targeted lint, test, or verification actions on relevant file changes.

### Requirement 34: Deployment plan and longevity (P0)

**User Story:** As an operator, I want a documented zero-cost deployment, so that the app stays live through 2027-01-29.

#### Acceptance Criteria

1. THE deployment documentation SHALL describe the topology: Render Static Site (Frontend), Render Free Web Service (Backend), and Neon Free (Database), with Gemini called only from the Backend.
2. THE deployment documentation SHALL list build commands, start commands, environment variables, Prisma migration steps, Database connectivity, CORS configuration, Health_Endpoints, cold-start behavior, recovery procedure, and free-tier constraints for each service.
3. THE deployment documentation SHALL describe a post-deployment verification checklist that includes readiness success, a cross-origin request from the deployed Frontend, Session creation, and the full Demo_Lab journey.
4. THE operator SHALL verify the deployed application at least once per week from submission until 2027-01-29, and SHALL record each check date in the deployment documentation.
5. THE deployment documentation SHALL list the monitoring steps for each free-tier limit (Neon CU-hours and storage, Render instance hours, Gemini quota).
6. THE deployment documentation SHALL include a minimal Database export and recovery procedure: the export command using the direct Neon connection string, the recovery steps that recreate the schema with `prisma migrate deploy` and optionally restore an export, and a statement that Session data is ephemeral and that recovery without a restore yields an empty but working system.
7. THE deployment documentation SHALL state that Neon Free, Render Free, and Gemini free-tier limits can change and are not guaranteed.
8. THE deployment documentation SHALL describe the behavior of the Backend after a Render Free instance restart, as defined in Requirement 38.7.

### Requirement 35: Hackathon submission (P0)

**User Story:** As a participant, I want a complete submission package, so that the project is eligible and judged fully.

#### Acceptance Criteria

1. THE submission SHALL include a functional public application URL, a public GitHub repository, an open-source license, the committed `.kiro/` directory, a public YouTube demo video shorter than 3 minutes, a project description, and an explanation of Kiro usage.
2. THE demo video SHALL show the full journey from Admission through Recovery using the Demo_Lab.
3. THE project description SHALL address the five criteria: Potential Impact, Technological Implementation, Design, Innovation/Idea, and Presentation.
4. THE project description SHALL state that Demo_Lab results are a controlled in-process simulation, using the wording that matches the Execution_Mode DIRECT_SERVICE_INVOCATION selected under Decision D-16 ("controlled in-process simulation", Requirement 37.3).
5. THE Sanitarium team SHALL complete the submission before the deadline of December 4, 2026 at 2:00 PM PT (user-confirmed from the official Kiroween 2026 Devpost page, Decision D-10), and SHALL re-confirm the deadline and the new-project eligibility rules (the project must be 100% newly created during the October 30 to December 4, 2026 submission period) from the official hackathon page before submitting.
6. THE project description and the demo video SHALL present testing of a user-provided API as roadmap work (P1: ExternalHttpExecutor and Egress_Guard behind one flag that is off by default) and SHALL NOT present that capability as available in the submitted release. (Added by A-15.)

### Requirement 36: Scope control (P0)

**User Story:** As the project owner, I want P0 finished first, so that the core journey is polished before extras.

#### Acceptance Criteria

1. THE project plan SHALL classify Requirements 1 to 12, 14 to 25, 27 to 29, and 32 to 38 as P0, Requirements 13, 26, 30, and 31 as P1, and Ollama or local inference, additional frameworks, concurrent load testing, and elaborate visual effects as P2. The decaying clinic visual direction, the bedside-monitor EKG, the journey clarity criteria, and the monitor sound of Requirements 27.6 to 27.38, 28.7 to 28.15, and 29.11 to 29.18 are P0 parts of Requirements 27 to 29, and "elaborate visual effects" means effects beyond them. (Clarified by A-15.)
2. THE project plan SHALL classify the criteria tagged `[P1]` (6.6 (the external Patient limit clause only), 6.8, 6.10, 6.11, 6.12, 6.13, 6.14, 7.6, 9.2, 11.7, 32.3.4, and 32.8) as P1 even though their parent requirements are P0.
3. WHILE any P0 requirement is incomplete, THE project plan SHALL NOT schedule P1 or P2 work.
4. THE Sanitarium MVP SHALL NOT include Ollama or local inference.
5. THE project plan SHALL treat the complete built-in Demo_Lab journey (Requirements 2 to 12, 14 to 20, 37, and 38) together with reliable deployment (Requirements 21 to 24 and 34) as the main objective, and SHALL deliver a deployed walking skeleton of that journey before any work on Requirements 25 (beyond the limits that the journey needs, which include the P0 input validation of Requirement 25.8, part of the walking skeleton scope), 27 to 29 polish, or 33 and 35 packaging.
6. THE project plan SHALL deliver the deterministic fallback paths (Requirements 9 and 15.5) before the Gemini integration, so that the journey never depends on Gemini.
7. THE project plan SHALL include a minimal export and recovery procedure in P0 (Requirement 34.6) and SHALL keep only the extras of Requirement 26 in P1.
8. THE project plan SHALL keep external testing, the history list UI, the forensic export, OpenAPI import, and the extended export and recovery toolkit after P0.
9. Given the submission deadline of December 4, 2026 at 2:00 PM PT, THE project plan SHALL define a cut line: the P0 walking skeleton and the full Demo_Lab journey SHALL be deployed first, and the polish items (the Watcher, forensic whispers, and elaborate animation) SHALL be scheduled last and SHALL be the first items reduced if time is short. Reduction means a static or simple version (for example a static Watcher eye and a simple findings summary line) and SHALL NOT remove the Watcher or the forensic whispers entirely, because both remain required UI surfaces under Requirement 27.3. The cut line SHALL be applied without removing any other P0 requirement and without removing any existing P0 requirement from the plan. Under the elaborate animation item, the project plan MAY reduce the decay effects (stains, smears, flicker, the darkening transition of Requirement 27.12, and the horror decorations of Requirement 27.18) and the EKG pen trace of Requirement 29.11 to static versions, and SHALL keep the Decay_Stage derivation and text (Requirements 27.8 to 27.11), the Stage_Color_Sets, the EKG_State texts, the Journey_Step_Bar, the result grouping, the Status_Area, and the sound accessibility rules (Requirements 28.10 to 28.14). (Amended by A-15.)

### Requirement 37: Execution mode transparency (P0)

**User Story:** As a judge, I want the interface to state truthfully how each request was executed, so that the simulation is never mistaken for a real network call.

#### Acceptance Criteria

1. THE Backend SHALL record the Execution_Mode in the metadata of every ExecutionResult, using one of DIRECT_SERVICE_INVOCATION, IN_PROCESS_HTTP_INJECTION, or EXTERNAL_HTTP (P1).
2. THE Backend SHALL set the Execution_Mode from the execution path that actually ran, and SHALL NOT set it from a configuration label or a constant that the executor did not verify.
3. THE Frontend SHALL map the recorded Execution_Mode to a label: DIRECT_SERVICE_INVOCATION to "CONTROLLED IN-PROCESS SIMULATION", IN_PROCESS_HTTP_INJECTION to "IN-PROCESS HTTP INJECTION (NO NETWORK)", and EXTERNAL_HTTP to "EXTERNAL HTTP REQUEST".
4. IF an ExecutionResult has a missing or unknown Execution_Mode, THEN THE Frontend SHALL display "EXECUTION MODE UNKNOWN" and SHALL NOT display any simulation or network claim.
5. THE Verification_Service SHALL persist the Execution_Mode of the before evidence and the after evidence of every Verification_Attempt, and THE Frontend SHALL display the label of each.
6. THE Sanitarium documentation and the Frontend help text SHALL state the simulation limitation of the selected mode: for DIRECT_SERVICE_INVOCATION the HTTP server, routing, DTO validation pipes, guards, interceptors, exception filters, TLS, and the Render platform are not exercised; for IN_PROCESS_HTTP_INJECTION the real socket, TLS, reverse proxy, and Render platform are not exercised.
7. WHERE the Execution_Mode is IN_PROCESS_HTTP_INJECTION, THE Frontend SHALL NOT claim that network, TLS, or the Render platform was exercised.
8. THE Frontend SHALL NOT use the word "real" to describe a Demo_Lab result.

### Requirement 38: Global resource protection (P0)

**User Story:** As an operator, I want limits that apply across all visitors, so that many Sessions cannot exhaust the free-tier Backend, Gemini quota, or Database.

#### Acceptance Criteria

1. THE Global_Limiter SHALL enforce configurable global limits, read from environment variables, for: concurrent Examinations, overall request rate, Session creation rate, Gemini requests per minute, Gemini requests per day, and concurrently active execution jobs. THE Gemini limits SHALL be set below the free-tier limits of the model of Requirement 9.9, which must be re-verified against current Google documentation at design time.
2. IF the number of running Examinations equals the concurrent Examination limit, THEN THE Backend SHALL reject a new Examination with HTTP 503, a Retry-After header, and a descriptive message, and THE Frontend SHALL show a themed capacity notice.
3. IF the overall request rate or the Session creation rate exceeds its limit, THEN THE Backend SHALL respond with HTTP 429 and a Retry-After header, and THE Frontend SHALL show a themed capacity notice.
4. IF an Examination cannot acquire a job lease because the number of active execution jobs equals its limit, THEN THE Backend SHALL reject the Examination with HTTP 503, a Retry-After header, and a descriptive message, SHALL release the Examination lease acquired at Examination start (Requirement 38.10), and SHALL leave no Examination row in the status RUNNING, and THE Frontend SHALL show the themed capacity notice.
5. IF the Gemini per-minute or per-day limit is reached, THEN THE Gemini_Client SHALL make no Gemini request and THE Test_Generator and THE Autopsy_Service SHALL use the Fallback_Generator with the reason category "rate limit".
6. THE Global_Limiter SHALL store the Gemini daily counter, the Gemini per-minute counter (a Database fixed-window counter, Requirement 38.20), the concurrent Examination slots, and the active execution job slots in the Database, with each slot carrying an expiry time (lease), so that these limits are consistent after a Render Free instance restart.
7. WHEN the Render Free instance restarts, THE Backend SHALL reset in-memory rate windows, SHALL keep Database-backed counters, SHALL treat expired leases as free, and SHALL mark each Examination left in the RUNNING status without a valid lease as INTERRUPTED on the next access, including access through the Examination polling endpoint (Requirement 29.7) and a read of the Examination by identifier.
8. THE Global_Limiter SHALL exempt the Health_Endpoints from the overall request rate limit, so that Awakening_Screen polling is never blocked, and Health_Endpoints requests SHALL NOT count as Session creation. Session creation SHALL count normally toward the Session creation budget of Requirement 38.21.
9. THE Backend SHALL validate the global limit settings at startup with the environment schema (Requirement 23.4).
10. THE Backend SHALL release the lease of an Examination or execution job when it completes, fails, or times out.
11. THE per-Session quotas and the global limits SHALL apply together, and the response SHALL identify which limit (per-Session or global) caused the rejection.

Lease duration, renewal, and reclamation (criteria 38.12 to 38.18). Numbers are proposals in Appendix D: lease TTL 120 s, renewal interval 30 s, renewal timeout 10 s, maximum Examination duration 90 s (baseline, test generation, TestRun, and classification, Requirement 7.7, which excludes Autopsy generation), finalize grace 5 s, maximum job duration 60 s (a sub-budget within the 90 s).

12. THE Backend SHALL enforce a maximum Examination duration covering the Examination lifecycle (start, baseline, AI test generation, TestRun execution, and classification, Requirement 7.7; Autopsy generation is a separate request with its own cap AUTOPSY_MAX_MS, Requirement 15.12) and a maximum execution job duration covering the TestRun only, each configurable, as a hard cap with a hard abort (cooperative cancellation checked between TestCase executions plus an overall deadline timer), and THE Backend SHALL validate at startup (Requirement 23.4) the invariants: renewal interval is less than half of the lease TTL, maximum job duration is less than or equal to the maximum Examination duration, the maximum Examination duration (EXAM_MAX_MS) plus the finalize grace (FINALIZE_GRACE_MS) is less than the lease TTL (proposed 90 s + 5 s against a 120 s TTL, a 25 s safety margin), and the lease renewal timeout (LEASE_RENEW_TIMEOUT_MS) is less than the lease renewal interval (LEASE_RENEW_INTERVAL_MS), and SHALL refuse to start if an invariant is violated. These invariants ensure that work ends before its lease can expire even if every renewal fails.
13. WHILE an Examination or execution job is running, THE Backend SHALL renew its lease at the configured renewal interval (proposed 30 s) by extending the lease expiry to Database time plus the lease TTL, and THE renewal SHALL be a conditional update that succeeds only if the lease row still carries the same owner token and its expiry is later than Database time, so that a lease that was reclaimed is never resurrected.
14. THE Backend SHALL measure renewal failure with its own renewal timer. IF the renewal query fails, returns zero rows, or does not complete within the renewal timeout LEASE_RENEW_TIMEOUT_MS (Appendix D, proposed 10 s, shorter than the renewal interval), THEN THE Backend SHALL abort the in-flight work cleanly through cooperative cancellation, persist the completed ExecutionResults, mark an Examination INTERRUPTED, and release the lease only if it still holds the owner token.
15. WHEN a slot is acquired, WHEN an Examination or job status is read, and WHEN the Backend starts after an instance restart, THE Global_Limiter SHALL lazily reclaim every lease whose expiry is not later than Database time (never process clocks), and THE Global_Limiter SHALL NOT reclaim any lease whose expiry is later than Database time, including a lease that is being renewed.
16. THE Backend SHALL generate a random owner token (at least 128 bits) for every lease at acquisition, SHALL store it in the lease row, and SHALL require it for renewal and release, so that a restarted instance (new process, new tokens) never treats a lease of another live instance as its own. A restarted instance SHALL treat the leases held by tokens it does not own as foreign, and SHALL free them only through expiry (Requirement 38.15). The Render Free deployment runs a single instance, and this rule keeps behavior correct if a second instance ever runs.
17. THE Global_Limiter SHALL perform lease acquire, renew, release, and reclaim as atomic Database operations (a single conditional statement or a single transaction with row-level locking), such that the number of unexpired leases of a slot kind never exceeds the configured limit under concurrent requests.
18. WHEN an Examination is marked INTERRUPTED (restart or failed renewal) or ABORTED_TIMEOUT (maximum duration exceeded), THE Frontend SHALL show the notices defined in Requirement 7.8, SHALL state that the completed ExecutionResults were kept and the rest were not executed, and SHALL show no Failure_Class for TestCases that were not executed.

Persistence of global limits (criteria 38.19 to 38.25).

19. THE Global_Limiter SHALL store the state of each global limit according to this table, and THE Backend documentation SHALL reproduce the table:

| Global limit                 | Store                                                                                                                              | Survives Render restart | Protection after restart                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------- |
| Concurrent Examination slots | Database lease rows (38.6)                                                                                                         | Yes                     | Slots held by live work stay held. Orphaned slots free after TTL. |
| Active execution job slots   | Database lease rows (38.6)                                                                                                         | Yes                     | Same as above.                                                    |
| Gemini requests per day      | Database counter (conditional upsert)                                                                                              | Yes                     | Daily cap unchanged.                                              |
| Gemini requests per minute   | Database fixed-window counter (conditional upsert, key is the minute of Database time)                                             | Yes                     | Per-minute cap unchanged.                                         |
| Session creation rate        | Database count of Sessions with created time within the last 60 s of Database time, plus the active Session cap (Requirement 25.3) | Yes                     | Creation budget unchanged.                                        |
| Overall request rate         | In-process memory (sliding or fixed window)                                                                                        | No (resets)             | Best-effort burst control only.                                   |

20. THE Global_Limiter SHALL enforce the Gemini per-minute limit with a Database-backed fixed-window counter, so that a restart cannot reset it (chosen over an in-memory counter because a free-tier Gemini quota breach would disable AI features for all visitors, and a restart is exactly the moment when a new burst can start), and THE Global_Limiter SHALL perform one conditional upsert per Gemini call that increments the counter only if the window count is below the limit, and SHALL treat zero rows affected as "limit reached" (Requirement 38.5).
21. THE Global_Limiter SHALL count Session creation requests, and not Health_Endpoints polls, toward the Session creation budget (10 per minute, Appendix D), and THE Global_Limiter SHALL enforce the Session creation rate by counting, with Database time, the Sessions whose created time is within the last 60 seconds, inside the create-Session transaction that is serialized by a transaction-scoped lock, so that a restart cannot reset the creation budget and no additional counter table or write is needed, and THE maximum active Sessions cap (Requirement 25.3, counted in the Database as active Sessions against Database time) SHALL act as a backstop.
22. THE Global_Limiter SHALL keep the overall request rate in process memory, SHALL document that it resets on every Render restart and is a best-effort burst control and not a security boundary, and SHALL rely for abuse protection on the Database-backed controls: Gemini per-minute and per-day caps, the Session creation budget, the slot leases, the active Session cap, and the per-Session execution quota (Requirement 11.6).
23. THE Sanitarium documentation SHALL state the worst-case exposure after a Render restart: at most one additional in-memory window of overall requests (proposed 120 requests) is admitted, and no Database-backed limit (Gemini per-minute, Gemini per-day, Session creation budget, slot leases, per-Session execution quota, active Session cap) is reset.
24. THE Global_Limiter SHALL bound the Database write load of the limits: at most one conditional upsert per Gemini call, at most one Session creation transaction per created Session (the count query is a read), at most one lease acquire, one release, and one renewal per renewal interval per running Examination or job (at most 3 lease renewals in the proposed 90 s maximum Examination duration under the 30 s interval, plus 1 acquire and 1 release), and no Database write on the request path for the overall request rate.
25. THE Backend SHALL expose each limit's store (Database or memory) in the rejection response metadata or the startup log, so that the table of Requirement 38.19 is verifiable by tests, and the Sanitarium test suite SHALL verify it (Requirement 32.11).

## Appendix A: Assumptions Challenged

| #    | Brief assumption                                                          | Issue                                                                                                                                                                                                                 | Resolution in this document                                                                                                                                                                                                                                                                                                      |
| ---- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-1  | Next.js `output: 'export'` is probably safe.                              | It is safe only when no Node-runtime features are used. Dynamic routes with runtime IDs, rewrites, middleware, and the default image optimizer are incompatible. Material UI and emotion need client-component setup. | Req 22 forbids those features and requires a validated `next build` before adoption. D-1 is resolved conditionally on that build gate and holds the fallback.                                                                                                                                                                    |
| A-2  | Render Static Site can reach the Backend like a private-network peer.     | Static Sites run in the browser. All calls are browser-to-public-HTTPS.                                                                                                                                               | Req 21.12, 22.1, 23.3.                                                                                                                                                                                                                                                                                                           |
| A-3  | A cleanup lock via PostgreSQL advisory lock.                              | Session-level advisory locks do not work reliably through PgBouncer transaction pooling, which Neon's pooled endpoint uses.                                                                                           | Req 4.3 and 4.4 require a lease row or transaction-scoped lock.                                                                                                                                                                                                                                                                  |
| A-4  | Neon pooled for runtime, direct for migrations.                           | The exact Prisma configuration depends on the Prisma major version (`directUrl` and `pgbouncer` flags, or `prisma.config.ts` in newer versions).                                                                      | Req 24.2 defers to the selected version. D-5 records the choice.                                                                                                                                                                                                                                                                 |
| A-5  | Render Free runs migrations on deploy.                                    | Render's pre-deploy command is believed to need a paid instance. This must be verified.                                                                                                                               | D-7. Req 24.7.                                                                                                                                                                                                                                                                                                                   |
| A-6  | A Flatline is a "server crash".                                           | A real crash would terminate the Backend. Demo_Lab can only simulate one.                                                                                                                                             | Flatline is defined as a simulated outcome. Req 12.9.                                                                                                                                                                                                                                                                            |
| A-7  | The in-process executor shows realistic NestJS behavior.                  | Direct service invocation skips pipes, guards, filters, and interceptors. In-process HTTP injection could exercise them without a socket, at some added complexity.                                                   | Req 12.1, 12.6, 12.7, 12.11 and Req 37 require honest labeling by recorded Execution_Mode. Appendix F compares the options. D-16 is resolved: direct invocation is the P0 method.                                                                                                                                                |
| A-8  | A hostname allowlist is enough SSRF defense.                              | DNS rebinding, redirects, and IPv4-mapped IPv6 can bypass hostname-only checks.                                                                                                                                       | Req 13.7 to 13.9 (P1) require resolved-IP validation, pinned connection, and redirect control.                                                                                                                                                                                                                                   |
| A-9  | Admission accepts any URL, while execution allows only allowlisted hosts. | These two statements conflict for a public MVP, and they also conflict with a P0 that has no external executor: a URL could be admitted that nothing can execute.                                                     | P0 admits only Demo_Lab selections (Req 6.1, 6.9). External URL admission, ExternalHttpExecutor, and the Egress_Guard ship together in P1 behind one flag (Req 6.8, 13.17 to 13.19).                                                                                                                                             |
| A-10 | Allowlisting httpbin.org and jsonplaceholder.typicode.com is harmless.    | Sending attack-style payloads to third-party hosts may violate their terms and turns the Backend into an outbound request source. Shipping this in P0 would also delay the Demo_Lab journey.                          | All external execution and all SSRF protections are P1 (Req 13), quota-limited, with inert canaries and documented third-party status. P0 has no outbound request path except Gemini. D-8 is resolved: deferred to P1.                                                                                                           |
| A-11 | Quotas can sit in Backend memory.                                         | Render Free instances sleep and restart, which clears memory.                                                                                                                                                         | Req 3.7, 11.6, 13.12, 38.6 require Database-backed counters where it matters.                                                                                                                                                                                                                                                    |
| A-12 | Both Zod and class-validator are needed.                                  | Two validators overlap.                                                                                                                                                                                               | D-6 is resolved with an explicit role split.                                                                                                                                                                                                                                                                                     |
| A-13 | localStorage Session_Token protects demo data.                            | The token is a bearer secret. Any script on the origin can read it. A short or reversible stored token would also leak all Sessions if the Database leaked.                                                           | The token is 256 random bits (Req 2.1). Only its SHA-256 hash is stored (Req 20.3). The raw token never appears in logs or URLs (Req 2.8). A fast hash is adequate for a 256-bit random value, since it cannot be brute-forced.                                                                                                  |
| A-14 | "Valid baseline still succeeds, preferably 200."                          | "Preferably" is not testable, and many valid endpoints return 201 or 204, so assuming 200 would fail correct endpoints.                                                                                               | Req 5.7, 6.10, 7.4, and 18.3 use a recorded Expected_Baseline (status code and response behavior). Demo_Lab takes it from the seed definition. External Patients (P1) supply it optionally. Verify Cure never assumes 200.                                                                                                       |
| A-15 | The Gemini free tier is dependable for judging.                           | Quotas, model names, and data terms can change. Many visitors can exhaust one key.                                                                                                                                    | Req 9.4 to 9.6, 16.6, 38.5. R-3.                                                                                                                                                                                                                                                                                                 |
| A-16 | Apply Treatment fixes "the" vulnerability.                                | Granularity was not stated. Claiming that one treatment fixes all findings would be false.                                                                                                                            | Each Demo_Lab Patient has one Primary_Vulnerability and one treatment (Req 5.7). A treatment resolves only that weakness (Req 17.11 to 17.13). Verify Cure is scoped to it (Req 18.10 to 18.12). D-2 resolved.                                                                                                                   |
| A-17 | Neon Free limits are fixed.                                               | They are the brief's documented values and may change.                                                                                                                                                                | Req 26.3, 26.4, and 34.7 require a dated re-verification.                                                                                                                                                                                                                                                                        |
| A-18 | Keep-alive pings are avoided, yet the Awakening flow polls readiness.     | Polling wakes Render and Neon. That is intended, but polling must be bounded.                                                                                                                                         | Req 21.5 and 21.10.                                                                                                                                                                                                                                                                                                              |
| A-19 | Gemini can supply the expected outcome of each TestCase.                  | A model can be wrong or manipulated, and a wrong expectation makes the Classifier mislabel findings.                                                                                                                  | Outcome_Rules compute the expected outcome. Gemini supplies payload and text only. A test item that carries an AI expectation is discarded, and only the optional untrusted note is kept (Req 8.9 to 8.12, 10.1, 10.8, 14.8).                                                                                                    |
| A-20 | Live telemetry needs Server-Sent Events or WebSockets.                    | A sequential Demo_Lab run finishes in a short time. EventSource cannot send the Session_Token header, and open streams keep Render and Neon awake.                                                                    | P0 derives telemetry from persisted ExecutionResults with bounded polling only while an Examination runs (Req 29.6 to 29.10). Appendix G. D-17.                                                                                                                                                                                  |
| A-21 | Everything should be redacted before it is stored.                        | Redacting stored payloads would break exact replay in Verify Cure. Demo_Lab payloads are synthetic, so no real secret is at risk.                                                                                     | Store Original_Payloads. Redact only Sanitized_Copies for Gemini, logs, and exports (Req 6.7, 10.9, 16.1, 16.7, 16.8). For external patients (P1) see D-18.                                                                                                                                                                      |
| A-22 | Per-Session quotas are enough to protect a public demo.                   | Session creation is anonymous, so one client can create many Sessions and receive fresh quotas each time.                                                                                                             | Global limits and a Session creation rate limit apply across all Sessions (Req 38). The Session creation budget is derived from Database time (Req 38.21), so a Render restart cannot reset it, and the active Session cap backs it up (Req 25.3). The overall request rate is in-memory and best-effort only (Req 38.22). D-19. |
| A-23 | An Examination needs a background job and streamed or polled progress.    | A Demo_Lab Examination is short and in-process, so a job queue and a polling loop add moving parts on a 0.1 CPU instance.                                                                                             | An Examination executes synchronously inside the HTTP request and returns its terminal status. The Frontend request timeout (105 s) exceeds the 90 s cap, and polling is only a recovery path (Req 7.9 to 7.12, 29.6 to 29.8). Autopsy is a separate request with its own cap (Req 15.12).                                       |

## Appendix B: Decisions

Status values: RESOLVED (settled), RESOLVED (conditional on gate V-n) when the decision depends on an external fact that the design document lists as an unverified gate, and OPEN (must be settled by the stated phase). All decisions D-1 to D-19 are now resolved. Pointers refer to sections of `design.md`.

| ID   | Decision                                                                           | Options                                                                                                                                                                             | Needed by             | Status and resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-1  | Frontend hosting if static export fails.                                           | Render Static Site with export (preferred), or Render Web Service with Next.js server (consumes the single free instance budget).                                                   | Design                | RESOLVED (conditional on gate V-1, the task-1 `next build` export gate, Req 22.6). Static export on a Render Static Site. If the gate fails, D-1 reopens. See design 3.1.                                                                                                                                                                                                                                                                                                                      |
| D-2  | Treatment granularity.                                                             | One Treatment_State per Patient, or one treatment per finding category.                                                                                                             | Design                | RESOLVED. One Primary_Vulnerability and one treatment per Demo_Lab Patient. One persisted Treatment_State per Patient. Finding-level granularity is a future enhancement (Req 5.7, 5.10, 17.11 to 17.13, 18.10 to 18.12).                                                                                                                                                                                                                                                                      |
| D-3  | Package manager and repository layout.                                             | npm/pnpm workspaces monorepo, or two packages. Not given in the brief.                                                                                                              | Design                | RESOLVED. pnpm workspaces monorepo with `frontend`, `backend`, and a small shared contracts package (design 2.3).                                                                                                                                                                                                                                                                                                                                                                              |
| D-4  | Session_Token storage on the server.                                               | One-way hash or clear text.                                                                                                                                                         | Design                | RESOLVED. 256-bit Web Crypto token. Only the SHA-256 hash is stored. The raw token never appears in logs or URLs (Req 2.1, 2.8, 20.3).                                                                                                                                                                                                                                                                                                                                                         |
| D-5  | Prisma major version and connection configuration.                                 | Depends on the version selected and Neon's pooled-endpoint support.                                                                                                                 | Design                | RESOLVED (conditional on gate V-6, transaction behavior through the Neon pooled endpoint). Prisma 7 with a driver adapter, the pooled string at runtime, and the direct string for migrations (design 3.3).                                                                                                                                                                                                                                                                                    |
| D-6  | Role split of Zod and class-validator.                                             | For example class-validator for HTTP DTOs and Zod for AI output and shared contracts.                                                                                               | Design                | RESOLVED. class-validator DTOs for HTTP requests, Zod for AI output, environment, and persisted JSON contracts (design 2.4).                                                                                                                                                                                                                                                                                                                                                                   |
| D-7  | Where migrations run on Render Free.                                               | In the build command, in the start command, or manually from a developer machine.                                                                                                   | Design                | RESOLVED (conditional on gate V-7, Render pre-deploy availability, and the first-deploy migration check). `prisma migrate deploy` runs in the build command (design 3.2.4). Recovery from a failed migration is the Neon SQL Editor (delete the unfinished `_prisma_migrations` row or mark it rolled back), or a fix-forward with a new migration pushed to `main`. Local runs are not possible because the development network blocks port 5432 (C-5).                                                                                                                                                                                                                                               |
| D-8  | Whether ExternalHttpExecutor ships at all.                                         | Ship as P1 with the Allowlist, or defer entirely.                                                                                                                                   | After P0              | RESOLVED. Defer to P1: ship P0 completely first, with no ExternalHttpExecutor and no Axios in P0. If P1 is reached, all of Req 13 ships together behind the single flag (Req 13.17 to 13.19). Design 3.6 holds the P1 design.                                                                                                                                                                                                                                                                  |
| D-9  | Reset behavior for history.                                                        | Keep history, or delete it, when a Patient is reset.                                                                                                                                | Design                | RESOLVED. Keep history and record a ResetEvent (Req 19.2, 19.5, 19.6, 25.5).                                                                                                                                                                                                                                                                                                                                                                                                                   |
| D-10 | Hackathon submission deadline, new-project rules, and permitted pre-existing work. | Confirm from the official hackathon page. The brief states no deadline.                                                                                                             | Before implementation | RESOLVED (user-confirmed from the official Kiroween 2026 Devpost page, not independently verified by this document). The submission deadline is December 4, 2026 at 2:00 PM PT. The project must be 100% newly created during the October 30 to December 4, 2026 submission period, so no pre-existing project-specific implementation is incorporated (Req 33.6). Judging continues through 2027-01-29. Req 35.5 keeps the requirement that the team re-confirms before submitting.           |
| D-11 | Gemini model name and the structured-output mechanism.                             | Select a currently available model and verify its free-tier limits.                                                                                                                 | Design                | RESOLVED (conditional on gate V-4: free-tier limits, SDK, and abort support, design 3.7) for the requirements: `gemini-2.5-flash` with structured JSON output through a `responseSchema` (JSON schema response), still validated by Zod (Req 9.9, 10.1, 15.11). The free-tier limits of the model must still be re-verified against current Google documentation at design time, and the global limits (5 per minute, 100 per day) must stay below them. No verified numbers are claimed here. |
| D-12 | Meaning of "meaningful activity" write throttle interval.                          | A proposed value is in Appendix D.                                                                                                                                                  | Design                | RESOLVED. 5 minutes (design 3.4).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D-13 | Whether Demo_Lab HTTP routes are exposed.                                          | Expose (useful for external examples) or omit (smaller attack surface).                                                                                                             | Design                | RESOLVED. No Demo_Lab HTTP routes in P0 (Req 12.8, design 3.5.1). A post-P0 injection spike would need an internal-only route.                                                                                                                                                                                                                                                                                                                                                                 |
| D-14 | Playwright target.                                                                 | Local stack only, or also the deployed application as a smoke test.                                                                                                                 | Design                | RESOLVED. Local Playwright stack for the full journey, plus a manual deployed smoke check from Req 34.3 (design 8.3).                                                                                                                                                                                                                                                                                                                                                                          |
| D-15 | Seed definitions and code context for Demo_Lab.                                    | Which Primary_Vulnerability, trigger condition, Expected_Baseline, treated behavior, and synthetic source snippet each Patient has.                                                 | Design                | RESOLVED. The exact seed definitions are in design 3.5.6 (Login: null password crashes; Transfer: negative amount crashes; Profile: privileged property).                                                                                                                                                                                                                                                                                                                                      |
| D-16 | In-process execution method for DemoLabExecutor.                                   | Direct service invocation (baseline), or in-process HTTP injection through Fastify `inject()` or light-my-request (Appendix F).                                                     | Design                | RESOLVED. Direct service invocation (design 3.5.1). In-process HTTP injection only as an optional post-P0 spike that meets the adoption rule in Appendix F.                                                                                                                                                                                                                                                                                                                                    |
| D-17 | Telemetry transport beyond P0.                                                     | Derived-from-persisted data with bounded polling (P0 baseline), or Server-Sent Events later.                                                                                        | After P0              | RESOLVED. Keep polling, no SSE (design 3.14, Appendix G). Polling interval and maximum duration are in Appendix D.                                                                                                                                                                                                                                                                                                                                                                             |
| D-18 | Storage of original payloads and headers that contain real credentials (P1).       | Refuse to persist credentials and mark them not replayable (safe default), store encrypted at rest with a Backend key, or require the user to re-enter credentials per Verify Cure. | Before P1 external    | RESOLVED (deferred with D-8). Safe default: never persist external credentials. P1 external Patients require re-entry of credentials for any replay, including Verify Cure (Req 6.11).                                                                                                                                                                                                                                                                                                         |
| D-19 | Per-client IP limiting for Session creation.                                       | Global Session creation rate only (baseline), or also per-IP limits using the Render forwarded client address.                                                                      | Design                | RESOLVED. Global limits only for the MVP, because per-IP limiting needs trusted proxy configuration that is not verified on Render (design 3.13).                                                                                                                                                                                                                                                                                                                                              |

Review notes on resolved items:

- Item 1 (Admission): Admission is Frontend state only. The Backend persists no selected Patient and no AdmissionEvent, and counts the validate-and-return request as meaningful activity through the throttled last-activity update (Glossary, Req 3.5, 6).
- Item 5 (Examination duration): the 90 s maximum covers the Examination lifecycle (baseline, AI test generation, TestRun, classification) and excludes Autopsy generation, which is a separate request with its own 15 s cap. The 60 s job maximum is a sub-budget. Gemini calls use the 12 s timeout, the budget is a hard cap, a Gemini call in an Examination is skipped when the remaining budget is below the Gemini timeout plus the 15 s execution reserve, and an insufficient remaining budget leads to the Fallback_Generator with the reason "time budget" (Req 7.7, 9.8, 9.10, 11.9, 15.10, 15.12, 38.12, Appendix D).
- Item 8 (Execution model): an Examination executes synchronously inside the HTTP request and returns a terminal status. Polling is only a recovery path for an Examination observed in RUNNING state. The Backend continues to completion within the cap after a client disconnect (Req 7.9 to 7.12, 29.6 to 29.8, 38.7, Appendix G).
- Item 9 (design amendments A-1 to A-14, approved): Autopsy is a separate request outside the 90 s cap (Req 7.7, 15.10, 15.12, 38.12). Test generation and execution are phases of one Examination request (Req 8.1, 11.2). Added fallback category "provider error" (Req 9.4, 9.8). Item-level strict AI validation (Req 8.11, 10.1). Apply Treatment is shown for the Primary_Vulnerability finding only (Req 17.1). No-op Reset records no ResetEvent (Req 19.1, 19.2, 19.7). HTTP 409 added (Req 20.5). Awakening wait 120 s and polling 150 s (Req 21.5, 29.7). Added limits and the 800 MB Database_Size_Guard (Req 2.11, 25.1, 25.9, Appendix D).
- Item 10 (December 4, 2026 deadline): D-10 is resolved with the user-confirmed deadline, D-8 and D-18 are deferred to P1, and Req 36.9 defines the cut line.
- Item 11 (Task 0.10 clean-ups, approved): (a) Req 38.4 now rejects an Examination that cannot acquire a job lease (P0 has no separate TestRun request) with HTTP 503, Retry-After, a descriptive message, and the themed capacity notice, and the Examination lease is released with no Examination row left RUNNING. (b) Req 27.3 and 36.9 state that the cut line may reduce the Watcher and forensic whispers to static or simple versions but never removes them. (c) New Req 7.13 defines clientRequestId idempotency (same Session and clientRequestId returns the existing Examination, 200 if terminal or 202 if RUNNING, no second Examination, uniqueness on (Session, clientRequestId)), referenced from Req 7.11 and 25.8.
- Item 12 (C-4, approved 2026-11-19): Req 20.5 allows HTTP 500 only for an unexpected internal error, with the standard error envelope (code INTERNAL_ERROR, generic message, requestId, no stack traces, SQL, payloads, or internals). The allowed error status set is 400, 401, 404, 409, 413, 429, 500 (unexpected internal error only), and 503.
- Item 13 (C-5, approved 2026-11-19): the D-7 recovery path is no longer a manual run from a developer machine. Recovery from a failed migration is the Neon SQL Editor (delete the unfinished `_prisma_migrations` row or mark it rolled back), or a fix-forward with a new migration pushed to `main`. Local runs are not possible because the development network blocks port 5432.
- Item 14 (A-15, user-approved 2026-11-22): Decaying clinic visual direction. This A-15 continues the amendment series A-1 to A-14 of design section 16 and is unrelated to row A-15 of Appendix A. (a) Visual direction "clean hospital that decays", styled as a 1980s hospital terminal: beige plastic casings, inset dark CRT screens for the EKG and telemetry, maroon keys for primary controls, and off-white chart paper with dark ink (Req 27.2, 27.6). (b) Four fixed Decay_Stages, STERILE, STAINED, DIMMING, DARK, derived per Room by a pure function of recorded data only (Req 27.8, 27.9), consistent with Req 29. Mapping as refined in (h): IDLE and STABLE to STERILE, RECOVERED to STAINED, ADVERSE to DIMMING, FLATLINE to DARK, from the latest terminal Examination only. The Admissions ward shows the most decayed Patient stage (27.10). The stage is stated as text (27.11). DARK darkens the open Room over 2 s once per response with a Newly_Observed_Flatline (27.12, 27.13, refined in (h)). RECOVERED restores the lights and keeps the stains (27.16). Reset shows the stage of the new epoch and keeps the "history preserved" text of Req 19.5 (27.17a, 27.17b). (c) Horror level: psychological plus stylized, non-photographic gore (smears, morgue-drawer Autopsy frame, toe tag, red-ink stamps), shown only when it matches the recorded state and never covering information (27.18 to 27.20). (d) Bedside-monitor EKG: pen trace in a loop with an erase gap, beats only from recorded results, fixed display rhythms per EKG_State, "NO PULSE" on FLATLINE, a flatline history strip on RECOVERED, "LEADS NOT CONNECTED" on IDLE with no trace (29.4 amended, 29.11 to 29.18). (e) Clarity: Journey_Step_Bar with the current step as text, one primary action and a one-sentence summary per step, results grouped by meaning behind a "Show details" control with all required columns and labels kept, and a compact Status_Area (27.21 to 27.27). (f) Monitor sound, ON by default, synthesized in the browser, started only after the first user interaction, with a persisted Sound_Toggle, text equivalents, WCAG 1.4.2 stop mechanism, mute within 100 ms, and one fixed maximum gain (27.28 to 27.33, 28.11 to 28.14). (g) Scope unchanged: exactly three seeded Patients; testing a user-provided API stays P1 and appears as roadmap in the description and video (35.6). Amended existing criteria: Req 27.1 (the fixed dark palette and the 2026-11-21 `accent` and `grid` tokens are replaced by one declared Stage_Color_Set per Decay_Stage in design; the rule "accent never conveys state" carries over to every decorative color, 27.7), 27.2 (1980s hospital terminal), 28.3 (pen trace, flicker, and darkening transition become static under reduced motion; sound unaffected), 28.5 (`role="img"` and `aria-label` stated), 29.4 ("LEADS NOT CONNECTED", no trace), 36.1 (decay, EKG, clarity, and sound criteria are P0 and are not the P2 "elaborate visual effects"), 36.9 (decay effects and the pen trace may be reduced to static versions under the elaborate animation item; stage derivation, stage text, color sets, step bar, grouping, Status_Area, and sound accessibility are never cut). Added criteria: 27.6 to 27.33, 28.7 to 28.15, 29.11 to 29.18, 35.6, and Glossary terms EKG_State, Current_Reset_Epoch, Room, Decay_Stage, Stage_Color_Set, Newly_Observed_Flatline, Journey_Step_Bar, Status_Area, Sound_Toggle. Criterion 27.22 resolves a conflict with the honesty rules: the Profile/Update Primary_Vulnerability is not a crash, so its third step reads "Finding recorded" instead of "Crash found", and 27.24 shows the Primary_Vulnerability finding, not "the crash", as the full chart. Criterion 29.17 keeps the display rhythm from being presented as a measured vital. Criterion 27.26 keeps the source and Execution_Mode labels visible without expanding the details. Proposed for design, not yet numbered: a new correctness property "FOR ALL recorded Patient data, the Decay_Stage is a function of recorded data only, and the Admissions ward stage equals the most decayed of the three Patient stages". It needs the user's approval before it is added to design section 6 and numbered (testing steering: implement only numbered properties). (h) Refinement after the requirement review of Req 27 (resolved 2026-11-22; design.md and tasks.md not yet updated). Amended in place: 27.1 (every Stage_Color_Set also declares text, control, focus indicator, chart-paper ink, casing text, CRT screen text, and stamp and tag text colors), 27.7 (a decorative color is never the only means of conveying a Failure_Class, EKG_State, Decay_Stage, or Verify Cure result, and never the color of a state role), 27.8 (latest terminal Examination only, including BASELINE_FAILED, INTERRUPTED, and ABORTED_TIMEOUT; NOT EXECUTED items do not count; the earlier-anomaly clause removed), 27.12 (one darkening transition per response that moves the open Room to DARK and holds at least one Newly_Observed_Flatline; none on the Admissions ward or a Room that is not open), 27.14 (DIMMING uses its Stage_Color_Set; flicker only between declared levels that pass 28.8), 27.15 and 27.16 (STAINED has full lighting; RECOVERED moves the open Room to STAINED), 27.19 (Patient-level tags and stamps only while the current EKG_State matches; finding-chart stamps name only the recorded Failure_Class under the copy rules; tag and stamp color pairs declared), 27.20 (decorations do not intercept input aimed at controls), 27.22 ("Finding recorded" follows the seed's untreated Primary_Vulnerability behavior, at all times), 27.23 (summary sentences follow the copy rules), 27.26 (BASELINE_FAILED status and continuation control shown without expansion), 27.27 (all active mandatory notices visible at once with full text), 27.31 (activation input defined; sound events before it are discarded, including on the Awakening_Screen), 27.32 (storage order localStorage, sessionStorage, memory), 27.33 (missing or unrecognized stored value falls back to ON). Split: 27.17 into 27.17a (effective reset shows the new epoch stage, STERILE until a new result, plus the history-preserved text) and 27.17b (no-op reset leaves stage and step unchanged and shows the already-initial notice); 27.24 into 27.24a (tightened NOT COVERED condition; summary line counts executed VALID_REJECTION results excluding the Baseline_Test and is omitted at zero) and 27.24b (no primary finding: no full chart and a statement that the tested payloads did not reproduce the primary weakness); 27.28 into 27.28a (beeps per display-rhythm beat while sound is ON in STABLE, ADVERSE, or RECOVERED, animated or static trace), 27.28b (flatline tone once on a change to FLATLINE and once on opening a Room already in FLATLINE), and 27.28c (alarm once per response with at least one Newly_Observed_Flatline, whatever view is open, with the matching aria-live announcement). Added: 27.34 (while the latest Examination is RUNNING, EKG_State and Decay_Stage come from the latest terminal Examination, IDLE if none, with "EXAMINATION IN PROGRESS" text and the step bar's primary action disabled), 27.35 (current journey step table, checked from step 7 down to step 1), 27.36 (Admissions ward shows step 1; each card has its own open control), 27.37 (controls on BEFORE RESET items stay secondary controls), 27.38 (a NOT_COVERED Verify Cure does not change the step). Glossary: Newly_Observed_Flatline now includes Verify Cure responses. Cross-references updated: 28.10 (27.28c) and 36.1 (27.6 to 27.38). Resolved questions (orchestrator decisions on the user's behalf, resolved 2026-11-22): Q1, the Decay_Stage uses the latest Examination only, with no Backend or view change, and the history list stays P1 (Req 30); Q2, a Flatline returned by a Verify Cure request counts as a Newly_Observed_Flatline; Q3, the flatline tone also plays once when the user opens a Room already in FLATLINE; Q4, the step 7 primary action is Reset Patient; Q5, BASELINE_FAILED keeps its existing EKG_State rule (STABLE, so STERILE), and Requirement 29 is unchanged; Q6, the ui-ux steering file will be updated separately to match A-15; Q7, a NOT_COVERED Verify Cure does not affect the Journey_Step_Bar.

## Appendix C: Unresolved Risks

| ID   | Risk                                                                                                                                                                                                     | Impact                                             | Mitigation direction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-1  | Render Free cold start (about 1 minute) plus Neon wake adds latency on first visit.                                                                                                                      | A judge may leave the Awakening_Screen.            | Req 21. Record the demo video after warm-up. Show wait progress.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| R-2  | Free-tier policy changes before 2027-01-29.                                                                                                                                                              | Outage during judging.                             | Weekly checks (Req 34.4). Documented recovery (Req 34.6, 26).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| R-3  | Gemini quota exhaustion from a shared key, or by many Sessions.                                                                                                                                          | AI features degrade.                               | Fallback labeling (Req 9). Global Gemini limits per minute (Database fixed-window counter) and per day (Database counter), both surviving a restart (Req 38.5, 38.6, 38.19, 38.20). Limits set below the verified quota.                                                                                                                                                                                                                                                                                                             |
| R-4  | Neon 100 CU-hour monthly cap reached by polling and traffic.                                                                                                                                             | Database unavailable.                              | Bounded polling (Req 21.5, 29.7, 29.8). Global request rate limit (Req 38). Monitor usage.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R-5  | Render free instance memory (512 MB) and 0.1 CPU limit build and runtime.                                                                                                                                | Build or crash failure, slow responses.            | Verify build on Render early (walking skeleton, Req 36.5). Conservative global limits (Appendix D).                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| R-6  | Public demo abused for storage fill, Gemini quota exhaustion, or CPU exhaustion. Outbound abuse exists only in P1 when the ExternalHttpExecutor is enabled.                                              | Cost, ban, full database, or unresponsive Backend. | Per-Session quotas (Req 25), global limits (Req 38), Database-backed protections that a restart cannot reset (Req 38.19 to 38.23; the in-memory overall request rate is only a best-effort burst control), capacity cap, no outbound request path in P0 other than Gemini, P1 flag default disabled (Req 13.17 to 13.19).                                                                                                                                                                                                            |
| R-7  | In-process simulation may be judged as "fake", and P0 has no external execution to counter that impression.                                                                                              | Technological Implementation score.                | Honest labeling by Execution_Mode (Req 37). Consider in-process HTTP injection (Appendix F). P1 external execution only after P0 is complete (D-8 resolved: deferred to P1).                                                                                                                                                                                                                                                                                                                                                         |
| R-8  | Insufficient or fabricated Kiro evidence may disqualify.                                                                                                                                                 | Disqualification.                                  | Req 33. Commit real configs only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| R-9  | Deadline (December 4, 2026 2:00 PM PT) and new-project rules (newly created October 30 to December 4, 2026) were user-confirmed, not independently verified, and must be re-confirmed before submission. | Disqualification.                                  | D-10 (resolved). Req 33.6 and 35.5 (re-confirm before submitting).                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| R-10 | Scope is large for the available time: about 16 days remain from 2026-11-18 to the December 4, 2026 deadline.                                                                                            | P0 incomplete.                                     | Req 36, including the walking-skeleton order (Req 36.5) and the cut line that reduces polish effects first (Req 36.9).                                                                                                                                                                                                                                                                                                                                                                                                               |
| R-11 | Prompt injection through stored payloads and responses.                                                                                                                                                  | Misleading reports.                                | Req 10 and 16.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| R-12 | Global limit state and active leases are lost or stale after a Render Free restart.                                                                                                                      | Slots stay occupied or limits reset unexpectedly.  | Database-backed leases with expiry (Req 38.6, 38.7). INTERRUPTED status for orphaned Examinations. Maximum durations below the TTL, owner-token renewal, abort on failed renewal, lazy reclaim by Database time, and atomic lease operations (Req 38.12 to 38.18, 7.7, 11.9). Residual risks: a Database outage longer than the TTL during a running Examination makes renewal fail and aborts it (INTERRUPTED), which is the intended safe outcome; after a restart the in-memory overall request window resets (Req 38.22, 38.23). |
| R-13 | In-process HTTP injection adds complexity or is mislabeled as network behavior.                                                                                                                          | Overclaiming, wasted time.                         | Baseline is direct invocation (D-16). Label by recorded mode (Req 37). Time-boxed spike with a documented fallback (Appendix F).                                                                                                                                                                                                                                                                                                                                                                                                     |
| R-14 | Single Treatment_State per Patient may lead visitors to expect that all findings are fixed.                                                                                                              | Perceived overclaiming.                            | Req 17.11, 17.12, 18.11, 18.12 state the scope of each treatment and list uncovered findings.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| R-16 | A synchronous Examination request approaches the Render request limit, and a Neon cold wake adds time inside the request.                                                                                | Request timeout or aborted Examination.            | Hard 90 s Examination cap that excludes Autopsy (Req 7.7, 15.12), Frontend timeout of 105 s (never below 100 s) with polling fallback (Req 7.10, 7.11), Awakening gate (readiness success) before any Examination (Req 21.2), Database wake retries (Req 24.5). The Render request time limit must be verified at design time.                                                                                                                                                                                                       |
| R-15 | Stored Original_Payloads could hold real credentials if external Patients are added (P1).                                                                                                                | Credential leak.                                   | Demo_Lab is synthetic only (Req 5.8). D-18 is resolved with the safe default: external credentials are never persisted, and replay requires re-entry (Req 6.11).                                                                                                                                                                                                                                                                                                                                                                     |

## Appendix D: Proposed Numeric Limits (to be confirmed)

These values are proposals, not values from the brief. The user must confirm or change them. Each value must be configurable.

| Limit                                                              | Proposed default                                 |
| ------------------------------------------------------------------ | ------------------------------------------------ |
| Maximum active Sessions                                            | 200                                              |
| Demo_Lab Patients per Session (P0)                                 | 3 (fixed, not configurable)                      |
| External Patients per Session (P1)                                 | 10                                               |
| Executions per Session per 24 hours                                | 300                                              |
| External requests per Session per 24 hours (P1)                    | 30                                               |
| Generated TestCases per Examination                                | 10 (minimum 8)                                   |
| Request payload size                                               | 16 KB                                            |
| Response body stored                                               | 8 KB                                             |
| Stack trace stored                                                 | 4 KB                                             |
| AI prompt size                                                     | 24 KB                                            |
| AutopsyReport size                                                 | 16 KB                                            |
| Examinations retained per Patient                                  | 10                                               |
| ResetEvents retained per Patient                                   | 50                                               |
| Cleanup interval                                                   | 1 hour                                           |
| Cleanup batch size                                                 | 100 Sessions                                     |
| Last-activity write throttle                                       | 5 minutes                                        |
| Awakening maximum total wait                                       | 120 seconds                                      |
| Gemini retries                                                     | 0                                                |
| Telemetry polling interval (while RUNNING)                         | 1500 ms                                          |
| Telemetry polling maximum duration                                 | 150 seconds                                      |
| Stored TestCase payload                                            | 4 KB                                             |
| Gemini maximum output tokens                                       | 2048                                             |
| Database size guard (new Sessions rejected with HTTP 503 above it) | 800 MB (80% of the 1 GB Neon Free storage limit) |

### Global limits (proposals for Render Free, 512 MB RAM and 0.1 CPU)

These values are conservative proposals. They are not measured. The design phase must confirm them with a load check on the deployed Backend. The Gemini values (5 requests per minute, 100 per day) must stay below the free-tier limits of the model selected under D-11 (`gemini-2.5-flash`). Those free-tier limits must be re-verified against current Google documentation at design time. This document does not state verified numbers.

| Global limit                                                                                                                               | Proposed default                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Concurrent Examinations                                                                                                                    | 2                                                                                       |
| Concurrently active execution jobs                                                                                                         | 2                                                                                       |
| Overall request rate (excluding Health_Endpoints)                                                                                          | 120 requests per minute                                                                 |
| Session creation rate                                                                                                                      | 10 per minute                                                                           |
| Gemini requests per minute                                                                                                                 | 5 (below the verified model limit)                                                      |
| Gemini requests per day                                                                                                                    | 100 (below the verified model limit)                                                    |
| Lease time to live for Examinations and jobs                                                                                               | 120 seconds                                                                             |
| Lease renewal interval                                                                                                                     | 30 seconds (less than TTL / 2 = 60 s)                                                   |
| Lease renewal timeout (`LEASE_RENEW_TIMEOUT_MS`)                                                                                           | 10 seconds (less than the 30 s renewal interval)                                        |
| Maximum Examination duration (`EXAM_MAX_MS`, hard cap, lifecycle: baseline, AI test generation, TestRun, classification; excludes Autopsy) | 90 seconds (plus 5 s finalize grace is less than TTL, 25 s margin)                      |
| Finalize grace after an abort (`FINALIZE_GRACE_MS`)                                                                                        | 5 seconds                                                                               |
| Execution reserve held back from test generation (`EXEC_RESERVE_MS`)                                                                       | 15 seconds                                                                              |
| Autopsy request cap (`AUTOPSY_MAX_MS`, separate request, outside the Examination cap)                                                      | 15 seconds (Gemini timeout of 12 s plus 3 s)                                            |
| Maximum execution job duration (hard abort, sub-budget within the Examination duration)                                                    | 60 seconds (at most the maximum Examination duration)                                   |
| Gemini call timeout (within the Examination budget)                                                                                        | 12 seconds (`GEMINI_TIMEOUT_MS`)                                                        |
| Frontend request timeout for the synchronous Examination request                                                                           | 105 seconds (never less than 100 seconds, longer than the maximum Examination duration) |
| Lease owner token                                                                                                                          | random, at least 128 bits, per lease                                                    |
| Retry-After value on capacity rejections                                                                                                   | 30 seconds                                                                              |

Invariants (validated at startup, Requirement 38.12): renewal interval < TTL / 2, maximum job duration <= maximum Examination duration, `EXAM_MAX_MS` + `FINALIZE_GRACE_MS` < `LEASE_TTL`, and `LEASE_RENEW_TIMEOUT_MS` < `LEASE_RENEW_INTERVAL_MS`. The Frontend request timeout (105 s) must exceed the maximum Examination duration (Requirement 7.10). The Autopsy cap (`AUTOPSY_MAX_MS`) must exceed the Gemini timeout. The alternative of a heartbeat without a maximum duration is rejected, because a stuck job with a working heartbeat would hold a slot indefinitely.

### Persistence of global limits (Requirement 38.19)

| Global limit                 | Store                                                           | Survives restart | Backend write load                                                                               |
| ---------------------------- | --------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------ |
| Concurrent Examination slots | Database lease rows                                             | Yes              | 1 acquire, up to 3 renewals, 1 release per Examination                                           |
| Active execution job slots   | Database lease rows                                             | Yes              | 1 acquire, up to 2 renewals, 1 release per job                                                   |
| Gemini requests per day      | Database counter                                                | Yes              | 1 conditional upsert per Gemini call                                                             |
| Gemini requests per minute   | Database fixed-window counter                                   | Yes              | Same upsert as above (one statement updates both counters, or two statements in one transaction) |
| Session creation rate        | Database count of recent Sessions (created time, Database time) | Yes              | No extra write                                                                                   |
| Overall request rate         | Process memory                                                  | No               | None                                                                                             |

Worst-case exposure after a restart: at most one extra in-memory window of overall requests (120). No Database-backed limit is reset.

Note: the proposed maximum active Sessions of 200 is a storage-based figure. With 0.1 CPU the practical concurrent user count is far lower, which is why concurrency is limited by the global limits above.

## Appendix E: Traceability to the Brief and Final Priority Classification

| Brief section                  | Requirements                                                                                                                                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Hackathon requirements       | 33, 35                                                                                                                                                                                                                 |
| 2 Product vision               | Introduction, Glossary, 14, 15, 17, 18                                                                                                                                                                                 |
| 3 Stack and deployment         | 22, 23, 24, 34                                                                                                                                                                                                         |
| 4 Database and sessions        | 2, 3 (3.5 Admission as meaningful activity), 4, 5 (5.7 includes Outcome_Rules contract), 19, 20                                                                                                                        |
| 5A Patient admission           | 5 (seeding), 6 (P0: select a seeded Demo_Lab Patient, 6.1 to 6.5, 6.7, 6.9, 6.15, P0 input limits in 25.8; P1: external Patient creation, 6.6 limit clause, 6.8, 6.10 to 6.14)                                         |
| 5B Baseline                    | 7 (7.6 is P1; 7.3 and 7.9 to 7.12 synchronous execution and continuation; 7.13 clientRequestId idempotency; 7.7 90 s Examination cap excluding Autopsy)                                                                |
| 5C AI testing                  | 8, 10                                                                                                                                                                                                                  |
| 5D Timeouts                    | 9 (9.2 is P1; 9.8 reason categories including provider error; 9.9 model and responseSchema; 9.10 time budget fallback with execution reserve)                                                                          |
| 5E Execution                   | P0: 11, 12, 37. P1: 13, 11.7                                                                                                                                                                                           |
| 6 Classification               | 14                                                                                                                                                                                                                     |
| 7 Autopsy                      | 15 (15.12 separate request with its own cap), 16                                                                                                                                                                       |
| 8 Treatment and cure           | 17, 18, 19, 20                                                                                                                                                                                                         |
| 9 Awakening and health         | 21                                                                                                                                                                                                                     |
| 10 Limits                      | 25 (including P0 input limits 25.8 and the Database_Size_Guard 25.9), 2.11, 38 (P0, including lease rules 38.12 to 38.18 and persistence rules 38.19 to 38.25). 26 (P1 extras). Minimal export and recovery: 34.6 (P0) |
| 11 UI                          | 27, 28, 29, 37                                                                                                                                                                                                         |
| 12 Testing                     | 32 (32.3.4 and 32.8 are P1)                                                                                                                                                                                            |
| 13 Kiro evidence               | 33                                                                                                                                                                                                                     |
| 14 Priorities                  | 36 (36.9 cut line)                                                                                                                                                                                                     |
| 15 Deployment and submission   | 1, 34, 35                                                                                                                                                                                                              |
| 16 Phase                       | All decisions D-1 to D-19 are resolved (Appendix B). D-1, D-5, D-7, and D-11 are conditional on design gates V-1, V-6, V-7, and V-4. D-8 and D-18 are deferred to P1.                                                  |
| Added by review (not in brief) | 37 (execution mode transparency), 38 (global resource protection), Appendix F, Appendix G                                                                                                                              |

### Final priority classification

| Priority | Items                                                                                                                                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0       | Requirements 1 to 12, 14 to 25, 27 to 29, 32 to 38. Includes minimal export and recovery procedure (34.6). Excludes the `[P1]` criteria listed below.                                                                                                                                       |
| P0 core  | Demo_Lab journey (2 to 12, 14 to 20, 37, 38) and reliable deployment (21 to 24, 34), delivered first as a walking skeleton (Req 36.5).                                                                                                                                                      |
| P1       | Requirements 13 (external execution and all SSRF protections), 26 (extended export and recovery), 30 (history UI and forensic export), 31 (OpenAPI import). Criteria 6.6 (external Patient limit clause), 6.8, 6.10, 6.11, 6.12, 6.13, 6.14, 7.6, 9.2, 11.7, 32.3.4, 32.8. Always after P0. |
| P2       | Ollama or local inference, additional frameworks, concurrent load testing, elaborate visual effects.                                                                                                                                                                                        |

## Appendix F: In-Process Execution Options

Basis: this comparison comes from general knowledge of NestJS, Fastify, Express, light-my-request, and Supertest. No web search was used and no current documentation was checked. The design phase must verify the API details against the current NestJS and Fastify documentation before it decides (D-16).

### Options

| Option                                 | Description                                                                                                                                                      | Exercises pipes, guards, filters, interceptors        | Opens a socket                  | Platform dependency                     | Added complexity                                                                                            | Notes                                                                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Direct service invocation           | The executor calls the Demo_Lab service through NestJS dependency injection.                                                                                     | No                                                    | No                              | None                                    | Lowest                                                                                                      | Baseline. Fully deterministic. Label: "CONTROLLED IN-PROCESS SIMULATION".                                                                |
| 2. Fastify injection                   | With the NestJS FastifyAdapter, `app.inject()` (from light-my-request) dispatches a synthetic request through the full Fastify and Nest pipeline.                | Yes, for the components registered on the application | No                              | Requires Fastify as the platform        | Low to medium. Needs a Demo_Lab controller, initialized app, and switching the platform if Express is used. | Adapter change affects CORS, body parsing, and middleware packages.                                                                      |
| 3. light-my-request against Express    | The standalone light-my-request library can dispatch into any Node request handler, so it can inject into the Express instance behind Nest (after `app.init()`). | Yes, for the components registered on the application | No                              | Works with the default Express platform | Low to medium. Needs a Demo_Lab controller and handler access.                                              | Avoids a platform change. Needs verification in design that Nest routing, pipes, and filters behave correctly with the injected request. |
| 4. Supertest in memory                 | Supertest wraps the HTTP server. If the server is not listening, Supertest binds an ephemeral loopback port.                                                     | Yes                                                   | Yes (ephemeral loopback socket) | Works with Express and Fastify          | Medium                                                                                                      | Conflicts with Requirement 12.2 for runtime use. Acceptable in tests only (Req 32.2).                                                    |
| 5. Loopback or public URL HTTP request | The executor calls the Backend by HTTP.                                                                                                                          | Yes                                                   | Yes                             | None                                    | Medium                                                                                                      | Rejected. Violates Requirements 12.2 and 12.3, and depends on the Render public URL.                                                     |

### Comparison

- Platform choice matters. Express is the NestJS default and has no built-in `inject()`. Fastify provides `inject()` natively. Choosing Fastify only for this feature changes the platform for CORS, body limits, and middleware, which is a cost that the benefit may not justify.
- Options 2 and 3 add real value: the Demo_Lab would then run behind the same DTO validation, guards, exception filters, and interceptors as external requests, so a "400" would come from the real pipeline. This reduces the "fake" perception (R-7).
- Options 2 and 3 add real risks: an internal Demo_Lab route is also reachable through the public socket unless a guard restricts it to in-process calls. Session authentication, the Global_Limiter, and CORS guards must handle injected requests correctly. The 0.1 CPU limit makes the extra request-object synthesis a small but non-zero cost.
- No in-process option exercises TLS, the Render reverse proxy, or the real network. The label must say so (Req 37.6, 37.7).

### Recommendation

Use direct service invocation (Option 1) as the requirements baseline. Adopt Option 2 or 3 only if a time-boxed design spike (proposal: at most half a day) shows all of the following: no socket is opened, an internal-only guard prevents public access to the injected route, the Session and Global_Limiter guards work with injected requests, memory use stays inside the Render Free limit, and the added code is small. Then set the Execution_Mode to IN_PROCESS_HTTP_INJECTION and use the label "IN-PROCESS HTTP INJECTION (NO NETWORK)".

### Fallback

If the spike fails any condition, or time is short, use Option 1 without further investigation. The Execution_Mode field (Req 37) makes the switch invisible to the rest of the contract.

Resolution (D-16): Option 1, direct service invocation, is the P0 execution method. Options 2 and 3 remain an optional spike after P0 only.

### Documented simulation limitation

In every mode the Demo_Lab is a simulation of an API, not a real remote service. In direct invocation mode the HTTP server, routing, DTO validation pipes, guards, interceptors, exception filters, TLS, and the Render platform are not exercised. In injection mode the real socket, TLS, reverse proxy, and Render platform are not exercised.

## Appendix G: Telemetry Transport Options

Basis: this comparison comes from general knowledge of Render, Neon, the browser EventSource API, and CORS. No web search was used. Render proxy timeouts and idle behavior must be verified in the design phase if SSE is reconsidered (D-17).

### Options

| Criterion                  | Derived from persisted results, with bounded polling (baseline)                                                                                                               | Server-Sent Events (SSE)                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fit for a sequential MVP   | High. The Examination executes synchronously inside one request (within the 90 s cap), so the response already carries all ExecutionResults. Polling is a recovery path only. | Low. There is little to stream.                                                                                                                                         |
| Session_Token handling     | Works with a request header.                                                                                                                                                  | The browser EventSource API cannot set custom headers. Passing the token in a URL would violate Requirement 2.8. A fetch-based stream avoids this at higher complexity. |
| Render Free behavior       | Short requests. The instance can sleep when idle.                                                                                                                             | An open stream is an active connection. It may keep the instance awake and may hit proxy idle or request time limits (must be verified).                                |
| Neon behavior              | Queries only while polling.                                                                                                                                                   | A stream that polls the Database internally keeps Neon compute awake and uses CU-hours (R-4).                                                                           |
| CORS                       | Standard CORS with a header.                                                                                                                                                  | Requires careful CORS and reconnect handling. EventSource reconnects automatically, which can multiply requests after a Backend sleep.                                  |
| Complexity                 | Lowest.                                                                                                                                                                       | Higher: stream lifecycle, backpressure, reconnect, and tests.                                                                                                           |
| Fidelity to Requirement 29 | Satisfied. State comes from recorded events.                                                                                                                                  | Satisfied but with no added value in P0.                                                                                                                                |

### Recommendation

Use the baseline. An Examination executes synchronously inside the HTTP request (Req 7.9), and the response returns the completed Examination with its persisted ExecutionResults, so the P0 journey needs no polling. The Frontend polls the status endpoint only when it observes or reloads into an Examination in RUNNING state (for example after a connection drop, a timeout, a reload during the request, or an interrupted restart), with a bounded interval and duration, backing off on HTTP 429 or 503 (Req 29.6 to 29.10). No SSE or WebSocket in P0.

### Decision

D-17 is resolved: keep polling and add no SSE or WebSocket in P0 (Appendix B).
