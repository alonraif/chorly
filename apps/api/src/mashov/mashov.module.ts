import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma.module';
import { PushModule } from '../push/push.module';
import { MashovController } from './mashov.controller';
import { MashovService } from './mashov.service';

@Module({
  imports: [PrismaModule, PushModule],
  controllers: [MashovController],
  providers: [MashovService],
})
export class MashovModule {}
