import { Body, Controller, Delete, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { MashovLinksSchema, MashovSettingsSchema, type MashovLinks, type MashovSettings } from '@chorly/shared';
import { AdminGuard } from '../common/session/admin.guard';
import { CurrentTenant } from '../common/session/current-tenant.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { MashovService } from './mashov.service';

@ApiTags('mashov')
@Controller('/family/mashov')
@UseGuards(AdminGuard)
export class MashovController {
  constructor(private readonly mashov: MashovService) {}

  @Get()
  @ApiOperation({ summary: 'Mashov homework sync: settings, last run and linked students (family admin). Never returns the password.' })
  get(@CurrentTenant() tenantId: string) {
    return this.mashov.get(tenantId);
  }

  @Put()
  @ApiOperation({ summary: 'Save the Mashov login and homework settings (family admin)' })
  save(@CurrentTenant() tenantId: string, @Body(new ZodValidationPipe(MashovSettingsSchema)) body: MashovSettings) {
    return this.mashov.save(tenantId, body);
  }

  @Post('/test')
  @ApiOperation({ summary: 'Sign in to Mashov and list the students the account sees (family admin)' })
  test(@CurrentTenant() tenantId: string) {
    return this.mashov.test(tenantId);
  }

  @Put('/links')
  @ApiOperation({ summary: 'Which child each Mashov student is (family admin)' })
  links(@CurrentTenant() tenantId: string, @Body(new ZodValidationPipe(MashovLinksSchema)) body: MashovLinks) {
    return this.mashov.saveLinks(tenantId, body);
  }

  @Post('/run')
  @ApiOperation({ summary: 'Import new homework now (family admin)' })
  run(@CurrentTenant() tenantId: string) {
    return this.mashov.runNow(tenantId);
  }

  @Delete()
  @ApiOperation({ summary: 'Remove the Mashov login and links; imported chores stay (family admin)' })
  remove(@CurrentTenant() tenantId: string) {
    return this.mashov.remove(tenantId);
  }
}
