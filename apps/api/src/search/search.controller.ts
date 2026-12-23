import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { Locale } from '../common/locale';
import { Public } from '../auth/decorators';
import { SearchQuery, SuggestQuery } from './dto';
import { SearchService } from './search.service';

@ApiTags('recherche')
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /**
   * La requête est validée ici plutôt que par le ValidationPipe global : les filtres d'attributs
   * (a.<clé>) dépendent du catalogue et ne peuvent pas être déclarés dans le DTO.
   */
  @Public()
  @Get()
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'city', required: false })
  @ApiQuery({ name: 'commune', required: false })
  @ApiQuery({ name: 'district', required: false })
  @ApiQuery({ name: 'lat', required: false })
  @ApiQuery({ name: 'lng', required: false })
  @ApiQuery({ name: 'radiusKm', required: false })
  @ApiQuery({ name: 'priceMin', required: false })
  @ApiQuery({ name: 'priceMax', required: false })
  @ApiQuery({ name: 'priceUnit', required: false })
  @ApiQuery({ name: 'condition', required: false })
  @ApiQuery({ name: 'delivery', required: false })
  @ApiQuery({ name: 'verified', required: false })
  @ApiQuery({ name: 'startsAt', required: false })
  @ApiQuery({ name: 'endsAt', required: false })
  @ApiQuery({ name: 'quantity', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'locale', required: false })
  @ApiOperation({
    summary:
      'Rechercher des annonces publiées ; filtres d’attributs : a.<clé>=…, a.<clé>.min=…, a.<clé>.max=…',
  })
  run(@Query() raw: Record<string, unknown>, @Locale() locale: string) {
    const known = Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('a.')));
    const dto = plainToInstance(SearchQuery, known);
    const errors = validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) {
      throw ApiError.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Paramètres de recherche invalides',
        errors.map((e) => ({ field: e.property, constraints: Object.values(e.constraints ?? {}) })),
      );
    }
    return this.search.search(dto, raw, locale);
  }

  @Public()
  @Get('suggestions')
  suggestions(@Query() q: SuggestQuery, @Locale() locale: string) {
    return this.search.suggest(q.q, locale);
  }
}
