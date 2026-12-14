import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { SaversClock } from '../savers/savers-clock';
import { OUTBOX_QUEUE } from './outbox.constants';
import { OutboxAdminService } from './outbox-admin.service';
import { OutboxDispatcher } from './outbox.dispatcher';
import { OutboxQueue } from './outbox.queue';
import { OutboxService } from './outbox.service';
import { OutboxWorker } from './outbox.worker';
import { Sv1EventsClient } from './sv1-events.client';

/**
 * Transactional outbox (ARCHITECTURE §4). S5: writer. S6: dispatcher to sv1 (queue `savers-outbox`: 5 s tick +
 * nudge on insert), admin replay.
 */
@Module({
  imports: [BullModule.registerQueue({ name: OUTBOX_QUEUE })],
  providers: [SaversClock, OutboxService, OutboxQueue, OutboxDispatcher, OutboxWorker, Sv1EventsClient, OutboxAdminService],
  exports: [OutboxService, OutboxDispatcher, OutboxAdminService],
})
export class OutboxModule {}
