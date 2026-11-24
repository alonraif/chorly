import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AppDownloadController } from './app-download.controller';
import { HealthController } from './health.controller';
import { UsersModule } from './users/users.module';
import { ChoresModule } from './chores/chores.module';
import { InstancesModule } from './instances/instances.module';
import { SessionMiddleware } from './common/session/session.middleware';
import { AdminGuard } from './common/session/admin.guard';
import { RequireUserGuard } from './common/session/require-user.guard';
import { PrismaModule } from './prisma.module';
import { RequireTenantGuard } from './common/session/require-tenant.guard';
import { FamilyModule } from './family/family.module';
import { AuthModule } from './auth/auth.module';
import { PushModule } from './push/push.module';
import { LocationModule } from './location/location.module';
import { DisplayModule } from './display/display.module';
import { ShoppingModule } from './shopping/shopping.module';
import { LocationShareModule } from './location-share/location-share.module';
import { MashovModule } from './mashov/mashov.module';
import { RemindersModule } from './reminders/reminders.module';

@Module({
  imports: [PrismaModule, PushModule, UsersModule, ChoresModule, InstancesModule, FamilyModule, AuthModule, LocationModule, DisplayModule, ShoppingModule, LocationShareModule, MashovModule, RemindersModule],
  controllers: [HealthController, AppDownloadController],
  providers: [SessionMiddleware, AdminGuard, RequireUserGuard, RequireTenantGuard],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SessionMiddleware).forRoutes('*');
  }
}
