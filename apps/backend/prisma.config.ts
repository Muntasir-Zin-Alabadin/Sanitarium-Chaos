// Prisma CLI configuration (Prisma 7). The only Prisma config file in this
// package: do not add prisma7.config.ts, which Prisma 7.10+ would prefer.
// The CLI (migrate, introspection) uses the direct, unpooled Neon URL
// (design 3.3). The runtime client uses the pooled DATABASE_URL through a
// driver adapter instead (src/prisma/create-prisma-client.ts).
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: env('DATABASE_URL_UNPOOLED'),
  },
});
