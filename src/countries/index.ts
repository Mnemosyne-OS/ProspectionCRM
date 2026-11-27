/** The country packs the app knows. A new country = a folder and one line here. */
import { FR_PACK } from './fr';
import type { CountryPack } from './types';

export const COUNTRY_PACKS: CountryPack[] = [FR_PACK];

export function packFor(code: string | undefined): CountryPack | undefined {
  return COUNTRY_PACKS.find((p) => p.code === code);
}
