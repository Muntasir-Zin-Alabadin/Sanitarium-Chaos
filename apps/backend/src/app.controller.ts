import { Controller, Get } from '@nestjs/common';
import { CONTRACTS_VERSION, FACILITY_NAME } from '@sanitarium/contracts';
import { PublicRoute } from './session/session-access';

export interface FacilityInfo {
  name: string;
  contractsVersion: string;
}

/** Facility name and contracts version only; no Session data, so no Session is needed. */
@PublicRoute()
@Controller()
export class AppController {
  @Get()
  getInfo(): FacilityInfo {
    return { name: FACILITY_NAME, contractsVersion: CONTRACTS_VERSION };
  }
}
