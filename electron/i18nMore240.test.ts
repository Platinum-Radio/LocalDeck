import {describe, expect, it} from 'vitest';
import {translateText} from '../src/i18n';
import {langMore240, dynamicMore240} from '../src/langMore240';

describe('LocalDeck 2.4 tool translations', () => {
  it('switches the additional tool labels without changing their Dutch sources', () => {
    for (const [source, target] of Object.entries(langMore240)) {
      expect(translateText(source, 'nl'), source).toBe(source);
      expect(translateText(source, 'en'), source).toBe(target);
    }
  });

  it('preserves project names in status and accessibility text', () => {
    expect(translateText('LocalDeck maakt Mijn Project startklaar.', 'en')).toBe('LocalDeck is preparing Mijn Project.');
    expect(translateText('  QR-code voor Mijn Naam  ', 'en')).toBe('  QR code for Mijn Naam  ');
    expect(translateText('Draait verborgen · PID 4300', 'en')).toBe('Running in the background · PID 4300');
    expect(dynamicMore240('D:\\websites\\Mijn bestand openen')).toBeUndefined();
    expect(dynamicMore240('https://example.test/')).toBeUndefined();
  });
});
