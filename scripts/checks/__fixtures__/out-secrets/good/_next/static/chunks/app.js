// Fixture: 0 violations. The API origin is inlined; "task-..." is not an sk- key.
const apiBase = 'https://example.invalid';
const label = 'task-abcdefghijklmnopqrstuvwxyz0123';
fetch(apiBase + '/sessions', { method: 'POST' }).then(() => label);
