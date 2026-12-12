/**
 * A tiny in-memory stand-in for the Prisma calls Preferred charities makes,
 * so the specs run the real services end to end (accept races, fallbacks,
 * releases, sweeps) without a database. Not a general Prisma fake: it knows
 * the operators and relations those services use, and nothing else.
 *
 * Named `*.helper-spec.ts` so the build leaves it out and Jest doesn't run it.
 */

type Row = Record<string, any>;

const OPERATORS = new Set(['in', 'notIn', 'not', 'lt', 'lte', 'gt', 'gte', 'equals']);

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : false;
  }
  return a === b;
}

function isOperatorObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) &&
    Object.keys(v).length > 0 && Object.keys(v).every((k) => OPERATORS.has(k));
}

function cmp(a: any, b: any): number {
  const x = a instanceof Date ? a.getTime() : a;
  const y = b instanceof Date ? b.getTime() : b;
  return x < y ? -1 : x > y ? 1 : 0;
}

function matchValue(actual: any, cond: any): boolean {
  if (isOperatorObject(cond)) {
    return Object.entries(cond).every(([op, v]) => {
      switch (op) {
        case 'in': return (v as unknown[]).some((x) => same(actual, x));
        case 'notIn': return !(v as unknown[]).some((x) => same(actual, x));
        case 'not': return isOperatorObject(v) ? !matchValue(actual, v) : !same(actual, v);
        case 'equals': return same(actual, v);
        case 'lt': return actual != null && cmp(actual, v) < 0;
        case 'lte': return actual != null && cmp(actual, v) <= 0;
        case 'gt': return actual != null && cmp(actual, v) > 0;
        case 'gte': return actual != null && cmp(actual, v) >= 0;
        default: return false;
      }
    });
  }
  return same(actual, cond);
}

export class FakeDb {
  readonly tables: Record<string, Row[]> = {
    consolidatedCollection: [],
    consolidatedCharityInvitation: [],
    foodListing: [],
    foodClaim: [],
  };
  readonly groups = new Map<number, Row>();
  readonly orgs = new Map<number, Row>();
  readonly sites = new Map<number, Row>();
  private seq = 1000;
  /** Set to make the next consolidatedCollection.update throw (e.g. a P2002). */
  failNextCollectionUpdate: Error | null = null;

  // ─── Relations ─────────────────────────────────────────────────────────────

  private relation(table: string, row: Row, key: string): unknown {
    if (table === 'consolidatedCollection') {
      if (key === 'group') return this.groups.get(row.groupId) ?? { name: 'Group', organisation: { name: 'Host' } };
      if (key === 'charityInvitations') return this.tables.consolidatedCharityInvitation.filter((i) => i.collectionId === row.id);
    }
    if (table === 'consolidatedCharityInvitation') {
      if (key === 'collection') return this.tables.consolidatedCollection.find((c) => c.id === row.collectionId);
      if (key === 'charityOrg') return this.orgs.get(row.charityOrgId) ?? { name: `Charity ${row.charityOrgId}` };
      if (key === 'charitySite') return this.sites.get(row.charitySiteId) ?? { contactMobile: null };
    }
    return undefined;
  }

  private relTable(table: string, key: string): string | null {
    if (table === 'consolidatedCharityInvitation' && key === 'collection') return 'consolidatedCollection';
    if (table === 'consolidatedCollection' && key === 'charityInvitations') return 'consolidatedCharityInvitation';
    return null;
  }

  private matches(table: string, row: Row, where: Row | undefined): boolean {
    if (!where) return true;
    return Object.entries(where).every(([key, cond]) => {
      if (cond === undefined) return true;
      if (key === 'AND') return (cond as Row[]).every((w) => this.matches(table, row, w));
      if (key === 'OR') return (cond as Row[]).some((w) => this.matches(table, row, w));
      if (key === 'NOT') {
        const list = Array.isArray(cond) ? cond : [cond];
        return list.every((w) => !this.matches(table, row, w));
      }
      const related = this.relTable(table, key);
      if (related) {
        const value = this.relation(table, row, key) as Row | undefined;
        return !!value && this.matches(related, value, cond as Row);
      }
      return matchValue(row[key], cond);
    });
  }

  /** A snapshot with the relations the services read, two levels deep. */
  private view(table: string, row: Row, args: Row = {}, depth = 2): Row {
    const out: Row = { ...row };
    if (depth <= 0) return out;
    const wanted = { ...(args.include ?? {}), ...(args.select ?? {}) };
    for (const key of ['group', 'charityInvitations', 'collection', 'charityOrg', 'charitySite']) {
      const value = this.relation(table, row, key);
      if (value === undefined) continue;
      const nested = (wanted[key] && typeof wanted[key] === 'object') ? wanted[key] : {};
      const related = this.relTable(table, key);
      if (Array.isArray(value)) {
        out[key] = value
          .filter((v) => !related || this.matches(related, v, nested.where))
          .map((v) => (related ? this.view(related, v, nested, depth - 1) : { ...v }));
      } else {
        out[key] = related ? this.view(related, value as Row, nested, depth - 1) : value;
      }
    }
    return out;
  }

  private sort(rows: Row[], orderBy: unknown): Row[] {
    const list = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    const simple = list.filter((o) => Object.values(o as Row).every((v) => v === 'asc' || v === 'desc'));
    if (!simple.length) return rows;
    return [...rows].sort((a, b) => {
      for (const o of simple) {
        const [k, dir] = Object.entries(o as Row)[0];
        const c = cmp(a[k], b[k]);
        if (c) return dir === 'asc' ? c : -c;
      }
      return 0;
    });
  }

  // ─── Model delegates ──────────────────────────────────────────────────────

  private delegate(table: string) {
    const rows = () => this.tables[table];
    const find = (where: Row | undefined) => rows().filter((r) => this.matches(table, r, where));
    const applyData = (row: Row, data: Row) => {
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && 'increment' in v) {
          row[k] = (row[k] ?? 0) + (v as Row).increment;
        } else {
          row[k] = v;
        }
      }
      row.updatedAt = new Date();
    };
    return {
      findUnique: async (args: Row) => {
        const r = find(args.where)[0];
        return r ? this.view(table, r, args) : null;
      },
      findUniqueOrThrow: async (args: Row) => {
        const r = find(args.where)[0];
        if (!r) throw new Error(`${table} not found: ${JSON.stringify(args.where)}`);
        return this.view(table, r, args);
      },
      findFirst: async (args: Row = {}) => {
        const r = this.sort(find(args.where), args.orderBy)[0];
        return r ? this.view(table, r, args) : null;
      },
      findMany: async (args: Row = {}) => {
        let list = this.sort(find(args.where), args.orderBy);
        if (args.take) list = list.slice(0, args.take);
        return list.map((r) => this.view(table, r, args));
      },
      count: async (args: Row = {}) => find(args.where).length,
      update: async (args: Row) => {
        if (table === 'consolidatedCollection' && this.failNextCollectionUpdate) {
          const err = this.failNextCollectionUpdate;
          this.failNextCollectionUpdate = null;
          throw err;
        }
        const r = find(args.where)[0];
        if (!r) throw new Error(`${table} not found for update`);
        applyData(r, args.data);
        return this.view(table, r, args);
      },
      updateMany: async (args: Row) => {
        const list = find(args.where);
        list.forEach((r) => applyData(r, args.data));
        return { count: list.length };
      },
      create: async (args: Row) => this.insert(table, args.data),
      createManyAndReturn: async (args: Row) => (args.data as Row[]).map((d) => this.insert(table, d)),
    };
  }

  insert(table: string, data: Row): Row {
    const row = { id: data.id ?? ++this.seq, createdAt: new Date(), updatedAt: new Date(), ...this.defaults(table), ...data };
    this.tables[table].push(row);
    return { ...row };
  }

  private defaults(table: string): Row {
    if (table === 'consolidatedCharityInvitation') {
      return { status: 'PENDING', closedReason: null, sentAt: new Date(), respondedAt: null, closedAt: null, reminderSentAt: null, round: 1 };
    }
    if (table === 'consolidatedCollection') {
      return {
        status: 'OPEN', collectorMode: 'PREFERRED_FIRST', preferredStatus: 'WAITING', preferredCharitySiteIds: [],
        openedToAllAt: null, openedToAllReason: null, invitationRound: 1, acceptedInvitationId: null,
        exclusiveReleasedAt: null, claimReminderAt: null, unclaimedHostAlertAt: null, masterListingId: null,
        reopenedUntil: null, organisationId: 1, groupId: 1, pointName: 'Dock A', pointAddress: '137 Beach St, Port Melbourne',
        pointLat: -37.84, pointLng: 144.94, participatingSiteIds: [1, 2, 3, 4], timezone: 'Australia/Melbourne',
      };
    }
    if (table === 'foodListing') return { releasedAt: null, releasedReason: null, exclusiveToOrgId: null, exclusiveToSiteId: null, exclusiveUntil: null };
    return {};
  }

  get client(): any {
    const client: Row = {
      $executeRaw: jest.fn(async () => 1),
      $queryRaw: jest.fn(async () => []),
    };
    for (const table of Object.keys(this.tables)) client[table] = this.delegate(table);
    client.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(client));
    return client;
  }

  collection(id: number): Row {
    return this.tables.consolidatedCollection.find((c) => c.id === id)!;
  }

  invitation(id: number): Row {
    return this.tables.consolidatedCharityInvitation.find((i) => i.id === id)!;
  }
}

export function mockNotifier(): any {
  const fns = [
    'pickupInvitation', 'invitationClosed', 'invitationCancelled', 'invitationReady', 'claimReminder',
    'charityAccepted', 'charityDeclined', 'charityWithdrawn', 'charitiesRemoved', 'openedToAll',
    'charityNotClaimed', 'releasedAfterWithdrawal', 'published', 'charityRecipientIds',
  ];
  return Object.fromEntries(fns.map((f) => [f, jest.fn(async () => undefined)]));
}

export function mockAudit(): any {
  return { actorFrom: jest.fn(async () => ({ userId: 1 })), log: jest.fn(async () => undefined) };
}
