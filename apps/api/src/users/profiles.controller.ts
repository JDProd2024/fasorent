import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';

/** Profil public d'un propriétaire (§10.2) : aucune donnée de contact, rien de sensible. */
@ApiTags('users')
@Controller('users')
export class ProfilesController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get(':id/profile')
  @ApiOperation({
    summary: 'Profil public : nom affiché, ville, ancienneté, vérification, note, annonces publiées',
  })
  async profile(@Param('id', new ParseUUIDPipe({ version: '7' })) id: string) {
    const u = await this.prisma.user.findFirst({
      where: { id, status: 'ACTIVE', deletedAt: null },
      select: {
        id: true,
        createdAt: true,
        userProfile: { select: { displayName: true, bio: true, city: true } },
      },
    });
    if (!u) throw ApiError.notFound('Profil introuvable');
    const [verified, rating, listings] = await Promise.all([
      this.prisma.verification.findFirst({
        where: {
          userId: id,
          kind: 'IDENTITY',
          status: 'VERIFIED',
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        select: { id: true },
      }),
      this.prisma.review.aggregate({
        where: { subjectUserId: id, status: 'PUBLISHED' },
        _avg: { rating: true },
        _count: true,
      }),
      this.prisma.listing.count({
        where: { ownerUserId: id, organizationId: null, status: 'PUBLISHED', deletedAt: null },
      }),
    ]);
    return {
      id: u.id,
      displayName: u.userProfile?.displayName ?? null,
      bio: u.userProfile?.bio ?? null,
      city: u.userProfile?.city ?? null,
      memberSince: u.createdAt,
      identityVerified: Boolean(verified),
      rating: {
        average: rating._avg.rating ? Math.round(rating._avg.rating * 10) / 10 : null,
        count: rating._count,
      },
      publishedListings: listings,
    };
  }
}
