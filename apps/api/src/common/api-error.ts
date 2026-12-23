import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@fasorent/types';

/** Erreur métier : porte un code normalisé, rendu tel quel par le filtre global. */
export class ApiError extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    readonly details?: unknown,
  ) {
    super({ code, message, details }, status);
  }

  static badRequest(code: ErrorCode, message: string, details?: unknown) {
    return new ApiError(code, message, HttpStatus.BAD_REQUEST, details);
  }
  /** Requête bien formée mais refusée par une règle métier (attribut obligatoire, catégorie fermée…). */
  static unprocessable(code: ErrorCode, message: string, details?: unknown) {
    return new ApiError(code, message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }
  static unauthorized(code: ErrorCode = ErrorCode.UNAUTHENTICATED, message = 'Authentification requise') {
    return new ApiError(code, message, HttpStatus.UNAUTHORIZED);
  }
  static forbidden(code: ErrorCode = ErrorCode.FORBIDDEN, message = 'Accès refusé', details?: unknown) {
    return new ApiError(code, message, HttpStatus.FORBIDDEN, details);
  }
  static notFound(message = 'Ressource introuvable') {
    return new ApiError(ErrorCode.NOT_FOUND, message, HttpStatus.NOT_FOUND);
  }
  static conflict(code: ErrorCode, message: string, details?: unknown) {
    return new ApiError(code, message, HttpStatus.CONFLICT, details);
  }
  static tooMany(code: ErrorCode, message: string, details?: unknown) {
    return new ApiError(code, message, HttpStatus.TOO_MANY_REQUESTS, details);
  }
}
