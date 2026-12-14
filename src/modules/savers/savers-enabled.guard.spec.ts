import { NotFoundException } from '@nestjs/common';
import { SaversEnabledGuard } from './savers-enabled.guard';
import { saversEnabled } from './savers.constants';

describe('SaversEnabledGuard', () => {
  const original = process.env.SAVERS_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.SAVERS_ENABLED;
    else process.env.SAVERS_ENABLED = original;
  });

  it('is off by default (flag unset) and answers 404', () => {
    delete process.env.SAVERS_ENABLED;
    expect(saversEnabled()).toBe(false);
    expect(() => new SaversEnabledGuard().canActivate()).toThrow(NotFoundException);
  });

  it.each(['false', '', '1', 'TRUE', 'yes'])('stays off for SAVERS_ENABLED=%p', (value) => {
    process.env.SAVERS_ENABLED = value;
    expect(() => new SaversEnabledGuard().canActivate()).toThrow(NotFoundException);
  });

  it('lets requests through when SAVERS_ENABLED=true', () => {
    process.env.SAVERS_ENABLED = 'true';
    expect(new SaversEnabledGuard().canActivate()).toBe(true);
  });
});
