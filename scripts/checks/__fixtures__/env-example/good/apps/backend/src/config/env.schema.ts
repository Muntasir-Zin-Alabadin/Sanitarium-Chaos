const envObject = z.strictObject({
  DATABASE_URL: databaseUrl('DATABASE_URL'),
  GEMINI_API_KEY: z.string().optional(),
  PORT: z.string().default('3001'),
});
