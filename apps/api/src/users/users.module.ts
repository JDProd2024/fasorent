import { ProfilesController } from './profiles.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuthModule],
  controllers: [UsersController, ProfilesController],
  providers: [UsersService],
})
export class UsersModule {}
