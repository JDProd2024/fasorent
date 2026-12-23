import { SetMetadata } from '@nestjs/common';
import { Permission } from '@fasorent/types';

export const REQUIRED_PERMISSIONS = 'fasorent:permissions';
export const REQUIRE_VERIFIED_PHONE = 'fasorent:verified-phone';

/** Exige toutes les permissions de plateforme listées (rôles FasoRent, §9.3). */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);

/** Exige un téléphone vérifié (A-21 : téléphone vérifié pour tous les usages transactionnels). */
export const RequireVerifiedPhone = () => SetMetadata(REQUIRE_VERIFIED_PHONE, true);
