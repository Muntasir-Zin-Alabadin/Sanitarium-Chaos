import { Module } from '@nestjs/common';
import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { SessionController } from '../session/session.controller';
import { SessionModule } from '../session/session.module';
import { PatientViewService } from './patient-view.service';
import { PatientsController } from './patients.controller';

/**
 * Patient views and the endpoints that return them. The Session endpoints live here too,
 * because SessionView embeds the three PatientViews (keeps SessionModule free of a cycle).
 */
@Module({
  imports: [SessionModule, DemoLabModule],
  providers: [PatientViewService],
  controllers: [SessionController, PatientsController],
})
export class PatientsModule {}
