import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ReminderInputSchema, ReminderUpdateSchema } from '@chorly/shared';
import { CurrentUser } from '../common/session/current-user.decorator';
import { RequireUserGuard } from '../common/session/require-user.guard';
import type { RequestUser } from '../common/session/session.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RemindersService } from './reminders.service';

// Anyone signed in, kids included, sets reminders for anyone in the family. The service checks who may do what to one.
@ApiTags('reminders')
@Controller('/reminders')
@UseGuards(RequireUserGuard)
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  @ApiOperation({ summary: 'Reminders this member can see, with whether each is open now' })
  list(@CurrentUser() user: RequestUser) {
    return this.reminders.list(user);
  }

  @Post()
  @ApiOperation({ summary: 'Set a reminder for someone, which tells them' })
  create(@CurrentUser() user: RequestUser, @Body(new ZodValidationPipe(ReminderInputSchema)) body: any) {
    return this.reminders.create(user, body);
  }

  @Patch('/:id')
  @ApiParam({ name: 'id' })
  @ApiOperation({ summary: 'Change a reminder you set' })
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body(new ZodValidationPipe(ReminderUpdateSchema)) body: any) {
    return this.reminders.update(user, id, body);
  }

  @Delete('/:id')
  @ApiParam({ name: 'id' })
  @ApiOperation({ summary: 'Cancel a reminder you set' })
  cancel(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.reminders.cancel(user, id);
  }

  @Post('/:id/close')
  @ApiParam({ name: 'id' })
  @ApiOperation({ summary: 'Close a reminder set for you (done or dismissed), which tells whoever set it' })
  close(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.reminders.close(user, id);
  }

  @Post('/:id/reopen')
  @ApiParam({ name: 'id' })
  @ApiOperation({ summary: 'Take back closing a reminder set for you' })
  reopen(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.reminders.reopen(user, id);
  }
}
