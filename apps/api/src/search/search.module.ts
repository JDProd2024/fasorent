import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module';
import { ListingsModule } from '../listings/listings.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [CategoriesModule, ListingsModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
