import { transaction, type Db } from "../db/index";
import { ensure } from "./security";

// Work for after the transaction. Waiting for a network inside it would hold a database
// connection, and its locks, for as long as the network takes to answer.
export class Deferred {
  constructor(
    readonly run: () => Promise<unknown>,
    // Optional durable local result while a separate revocation is pending.
    readonly committed?: object,
    // Apply a confirmed remote change together with its request key and audit entry.
    readonly persist?: (db: Db) => Promise<void>,
  ) {}
}

// A transaction may request one batch of read-only checks after authorization
// and validation. Roll back before contacting storage or a provider. Run the
// local checks again under fresh locks, including any grant, revision, quota
// and idempotency checks. Never use this for a remote mutation.
export type ReadOutside = <T>(key: string, read: () => Promise<T>) => T;

class PendingRead extends Error {
  constructor(
    readonly key: string,
    readonly read: () => Promise<unknown>,
  ) {
    super();
  }
}

export async function checkedTransaction<R>(work: (db: Db, outside: ReadOutside) => Promise<R>) {
  try {
    return await transaction((db) =>
      work(db, (key, read) => {
        throw new PendingRead(key, read);
      }),
    );
  } catch (error) {
    if (!(error instanceof PendingRead)) throw error;
    const outcome = await error.read().then(
      (value) => ({ value }),
      (failure: unknown) => ({ failure }),
    );
    return transaction((db) =>
      work(db, <T>(key: string) => {
        ensure(key === error.key, "stale_revision", 409);
        if ("failure" in outcome) throw outcome.failure;
        return outcome.value as T;
      }),
    );
  }
}
