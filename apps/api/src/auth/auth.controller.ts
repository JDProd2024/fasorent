import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { requestMeta } from '../common/request-context';
import { AuthService } from './auth.service';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from './decorators';
import {
  LoginDto,
  LogoutDto,
  MfaCodeDto,
  MfaLoginDto,
  PhoneDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyPhoneDto,
} from './dto';

/** Limites plus strictes sur les routes exposées au bourrage d'identifiants et à l'envoi de SMS. */
const STRICT = { default: { limit: 10, ttl: 60_000 } };
const SMS = { default: { limit: 5, ttl: 60_000 } };
// Renouvellement : appelé à chaque ouverture du site ou de l'appli, souvent derrière un NAT d'opérateur
// partagé ; le jeton (256 bits, usage unique) ne se devine pas, la limite ne vise que l'abus.
const REFRESH = { default: { limit: 60, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(SMS)
  @Post('register')
  @ApiOperation({ summary: 'Créer un compte ; un code de vérification est envoyé par SMS' })
  register(@Body() dto: RegisterDto, @Req() req: AuthedRequest) {
    return this.auth.register(dto, requestMeta(req));
  }

  @Public()
  @Throttle(STRICT)
  @Post('verify-phone')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Vérifier le téléphone avec le code reçu ; ouvre une session' })
  verifyPhone(@Body() dto: VerifyPhoneDto, @Req() req: AuthedRequest) {
    return this.auth.verifyPhone(dto.phone, dto.code, requestMeta(req));
  }

  @Public()
  @Throttle(SMS)
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Renvoyer le code de vérification (réponse identique que le numéro soit inscrit ou non)',
  })
  async resend(@Body() dto: PhoneDto) {
    await this.auth.resendVerification(dto.phone);
    return { status: 'accepted' };
  }

  @Public()
  @Throttle(STRICT)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Connexion par téléphone et mot de passe ; renvoie mfaRequired si le TOTP est actif',
  })
  login(@Body() dto: LoginDto, @Req() req: AuthedRequest) {
    return this.auth.login(dto.phone, dto.password, requestMeta(req));
  }

  @Public()
  @Throttle(STRICT)
  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Second facteur de la connexion : code TOTP' })
  loginMfa(@Body() dto: MfaLoginDto, @Req() req: AuthedRequest) {
    return this.auth.loginMfa(dto.mfaToken, dto.code, requestMeta(req));
  }

  @Public()
  @Throttle(REFRESH)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Échanger le jeton de rafraîchissement (rotatif, usage unique)' })
  refresh(@Body() dto: RefreshDto, @Req() req: AuthedRequest) {
    return this.auth.refresh(dto.refreshToken, requestMeta(req));
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Fermer la session courante, ou toutes les sessions' })
  async logout(@CurrentAuth() auth: AuthContext, @Body() dto: LogoutDto, @Req() req: AuthedRequest) {
    await this.auth.logout(auth.userId, auth.sessionId, dto.all ?? false, requestMeta(req));
  }

  @Public()
  @Throttle(SMS)
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Demander un code de réinitialisation (réponse identique que le numéro soit inscrit ou non)',
  })
  async forgotPassword(@Body() dto: PhoneDto, @Req() req: AuthedRequest) {
    await this.auth.forgotPassword(dto.phone, requestMeta(req));
    return { status: 'accepted' };
  }

  @Public()
  @Throttle(STRICT)
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Définir un nouveau mot de passe ; toutes les sessions sont fermées' })
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() req: AuthedRequest) {
    await this.auth.resetPassword(dto.phone, dto.code, dto.newPassword, requestMeta(req));
  }

  @ApiBearerAuth()
  @Post('mfa/setup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Générer un secret TOTP (à scanner dans une application d’authentification)' })
  mfaSetup(@CurrentAuth() auth: AuthContext) {
    return this.auth.mfaSetup(auth.userId);
  }

  @ApiBearerAuth()
  @Throttle(STRICT)
  @Post('mfa/enable')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Activer le TOTP en confirmant un premier code ; élève la session courante' })
  async mfaEnable(@CurrentAuth() auth: AuthContext, @Body() dto: MfaCodeDto, @Req() req: AuthedRequest) {
    await this.auth.mfaEnable(auth.userId, auth.sessionId, dto.code, requestMeta(req));
  }
}
