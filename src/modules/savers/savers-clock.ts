import { Injectable } from '@nestjs/common';

/** "Now" for Savers rules that depend on the date (fee months, effective dates). Specs override it. */
@Injectable()
export class SaversClock {
  now(): Date {
    return new Date();
  }
}
