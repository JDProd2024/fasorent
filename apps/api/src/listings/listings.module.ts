import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module';
import { InventoryController } from '../inventory/inventory.controller';
import { InventoryService } from '../inventory/inventory.service';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ListingsController, ModerationController } from './listings.controller';
import { ListingsService } from './listings.service';
import { VerificationsController } from './verifications.controller';

@Module({
  imports: [CategoriesModule, OrganizationsModule],
  controllers: [ListingsController, ModerationController, InventoryController, VerificationsController],
  providers: [ListingsService, InventoryService],
  exports: [ListingsService],
})
export class ListingsModule {}
