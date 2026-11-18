import { Controller, Get } from '@nestjs/common';
import { CONTRACTS_VERSION, FACILITY_NAME } from '@sanitarium/contracts';

export interface FacilityInfo {
  name: string;
  contractsVersion: string;
}

@Controller()
export class AppController {
  @Get()
  getInfo(): FacilityInfo {
    return { name: FACILITY_NAME, contractsVersion: CONTRACTS_VERSION };
  }
}
