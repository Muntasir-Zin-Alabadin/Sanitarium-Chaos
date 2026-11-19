import { Controller, Get } from '@nestjs/common';

export interface LiveStatus {
  status: 'ok';
}

// Liveness probe for the Render health check (design 3.2.7). It must never touch
// the database, so platform checks do not wake Neon.
@Controller('health')
export class HealthController {
  @Get('live')
  live(): LiveStatus {
    return { status: 'ok' };
  }
}
