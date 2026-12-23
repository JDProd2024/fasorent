import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from './api-error';

export interface ParsedPhone {
  e164: string;
  countryCode: string;
}

/**
 * Normalise un numéro en E.164. Un numéro sans indicatif est lu comme burkinabè.
 * Seuls les numéros mobiles (ou fixes/mobiles indistinguables) sont acceptés : l'OTP part par SMS.
 */
export function parsePhone(raw: string, defaultCountry: 'BF' = 'BF'): ParsedPhone {
  const phone = parsePhoneNumberFromString(raw, defaultCountry);
  const type = phone?.getType();
  if (
    !phone ||
    !phone.isValid() ||
    !phone.country ||
    (type && type !== 'MOBILE' && type !== 'FIXED_LINE_OR_MOBILE')
  ) {
    throw ApiError.badRequest(ErrorCode.PHONE_INVALID, 'Numéro de téléphone mobile invalide');
  }
  return { e164: phone.number, countryCode: phone.country };
}

/** Masque un numéro pour l'affichage et les journaux : +226 •• •• 45 67. */
export function maskPhone(e164: string): string {
  return e164.slice(0, 4) + ' •• •• ' + e164.slice(-4, -2) + ' ' + e164.slice(-2);
}
