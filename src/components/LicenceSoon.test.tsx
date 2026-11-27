/**
 * The « free early access · licence required soon » chip (decided 2026-11-26): always in the
 * top bar, in the person's language, and it opens the licence page of the
 * site in that same language.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLangMode } from '../i18n';
import fr from '../locales/fr.json';
import en from '../locales/en.json';
import { LicenceSoon, licencePageUrl } from './LicenceSoon';

afterEach(() => {
  act(() => setLangMode('auto'));
  vi.restoreAllMocks();
});

describe('LicenceSoon', () => {
  it('points each language at its own licence page', () => {
    expect(licencePageUrl('en')).toBe('https://mnemosyne-os.io/licence');
    expect(licencePageUrl('fr')).toBe('https://mnemosyne-os.io/fr/licence');
    expect(licencePageUrl('es')).toBe('https://mnemosyne-os.io/es/licence');
  });

  it('says it in French and opens the French licence page', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    act(() => setLangMode('fr'));
    render(<LicenceSoon />);
    const link = screen.getByRole('link', { name: fr['licenceSoon.label'] });
    expect(link.getAttribute('href')).toBe('https://mnemosyne-os.io/fr/licence');
    expect(link.getAttribute('title')).toBe(fr['licenceSoon.title']);
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith('https://mnemosyne-os.io/fr/licence', '_blank', 'noopener');
  });

  it('follows the language when it changes', () => {
    act(() => setLangMode('fr'));
    render(<LicenceSoon />);
    act(() => setLangMode('en'));
    expect(screen.getByRole('link', { name: en['licenceSoon.label'] }).getAttribute('href')).toBe('https://mnemosyne-os.io/licence');
  });
});
