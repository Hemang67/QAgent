import { describe, expect, it } from 'vitest';
import { baseScore, cvssFor, severityBand } from '../src/engine/security/cvss';

describe('CVSS 3.1 base score', () => {
  // Reference vectors and scores from the FIRST CVSS v3.1 specification and the NVD calculator
  it('matches published reference scores', () => {
    expect(baseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(9.8);
    expect(baseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N')).toBe(6.1); // reflected XSS
    expect(baseScore('CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N')).toBe(6.5); // IDOR
    expect(baseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N')).toBe(7.5);
    expect(baseScore('CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N')).toBe(5.9);
    expect(baseScore('CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N')).toBe(5.4); // stored XSS
    expect(baseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N')).toBe(9.1);
    expect(baseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N')).toBe(0);
  });

  it('rejects an unparseable vector', () => {
    expect(baseScore('nonsense')).toBeNull();
    expect(baseScore('CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBeNull();
  });

  it('bands scores the way the spec does', () => {
    expect(severityBand(0)).toBe('None');
    expect(severityBand(3.9)).toBe('Low');
    expect(severityBand(4.0)).toBe('Medium');
    expect(severityBand(7.0)).toBe('High');
    expect(severityBand(9.8)).toBe('Critical');
  });

  it('scores a finding by its check, and uses the Critical vector for a Critical finding', () => {
    expect(cvssFor({ severity: 'High', check: 'SQL injection signals', url: '', evidence: '', fix: '' }).score).toBe(9.8);
    expect(cvssFor({ severity: 'Critical', check: 'Exposed files and URLs', url: '', evidence: '', fix: '' }).score).toBe(9.8);
    // An unmapped check falls back to its severity band
    expect(cvssFor({ severity: 'Low', check: 'Some new check', url: '', evidence: '', fix: '' }).score).toBeGreaterThan(0);
  });

  it('has a class vector for each API and GraphQL check', () => {
    const expected: Record<string, string> = {
      'API missing authentication': 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
      'Broken object level authorization': 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',
      'Excessive data exposure': 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N',
      'GraphQL introspection': 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N',
      'Mass assignment': 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:N',
      'Write object-level authorization': 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:H/A:N',
    };
    for (const [check, vector] of Object.entries(expected)) {
      // Low falls back to a different vector from all of these, so only the class mapping can match
      expect(cvssFor({ severity: 'Low', check, url: '', evidence: '', fix: '' }).vector).toBe(vector);
      expect(baseScore(vector)).not.toBeNull();
    }
  });
});
