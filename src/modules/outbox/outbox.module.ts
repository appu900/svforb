import { Module } from '@nestjs/common';
import { OutboxService } from './outbox.service';

/** Outbox writer (S5). The dispatcher to sv1 is added in S6. */
@Module({
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}
