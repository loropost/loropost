"use client";
import { useState, type ReactNode } from "react";
import {
  BellRing,
  CalendarClock,
  Copy,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Rss,
  Send,
  Tag,
  Trash2,
} from "lucide-react";
import { alertEvents, type Operation } from "@loro/contracts/index";
import {
  api,
  dateLabel,
  Empty,
  Group,
  Modal,
  NetworkIcon,
  requestId,
  Spinner,
  State,
  useAction,
  useQuery,
  useStudio,
  ZoneSelect,
} from "./common";
import { LabelChip } from "./label-chip";
import {
  DayPicker,
  daysLabel,
  LabelForm,
  TimeList,
  useLabels,
  useQueues,
  weekdays,
  type LabelRow,
  type Queue,
  type Recurrence,
} from "./planning";

const tabs = ["queues", "repeating", "feeds", "labels", "webhooks"] as const;
export function Automation() {
  const { t } = useStudio();
  const [tab, setTab] = useState<(typeof tabs)[number]>("queues");
  const Section = {
    queues: Queues,
    repeating: Repeating,
    feeds: Feeds,
    labels: Labels,
    webhooks: Hooks,
  }[tab];
  return (
    <div className="flow spacious">
      <div className="segmented fit wrap">
        {tabs.map((item) => (
          <button key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>
            {t(item)}
          </button>
        ))}
      </div>
      <Section />
    </div>
  );
}
function Panel({
  title,
  help,
  add,
  addLabel,
  children,
}: {
  title: string;
  help: string;
  add?: () => void;
  addLabel?: string;
  children: ReactNode;
}) {
  const { t } = useStudio();
  return (
    <section className="card padded flow">
      <div className="toolbar-row">
        <h2>{t(title)}</h2>
        {add && (
          <button className="secondary" onClick={add}>
            <Plus size={16} />
            {t(addLabel!)}
          </button>
        )}
      </div>
      <p>{t(help)}</p>
      {children}
    </section>
  );
}
// Every change refreshes the dashboard, because queues and series alter the calendar.
function useChange() {
  const { brand, refresh, t, notify } = useStudio();
  const { busy, run } = useAction();
  const change = (operation: Operation, input: object, confirmation?: string, message = "saved") =>
    run(async () => {
      if (confirmation && !window.confirm(t(confirmation))) return;
      await api(operation, { brandId: brand.id, requestId: requestId(), ...input });
      notify(t(message));
      refresh();
    });
  return { busy, change };
}
function Loading<T>({
  query,
  children,
}: {
  query: { data?: { items: T[] }; error?: string };
  children: (items: T[]) => ReactNode;
}) {
  if (query.error) return <p className="error">{query.error}</p>;
  return query.data ? children(query.data.items) : <Spinner />;
}
function IconAction({
  label,
  name,
  danger,
  disabled,
  act,
  children,
}: {
  label: string;
  name: string;
  danger?: boolean;
  disabled?: boolean;
  act: () => void;
  children: ReactNode;
}) {
  const { t } = useStudio();
  return (
    <button
      type="button"
      className={"icon-btn" + (danger ? " danger" : "")}
      disabled={disabled}
      title={t(label)}
      aria-label={t(label) + " · " + name}
      onClick={act}
    >
      {children}
    </button>
  );
}
function Networks({ ids }: { ids: string[] }) {
  const { allAccounts } = useStudio();
  const used = allAccounts.filter((account) => ids.includes(account.id));
  return (
    <span className="social-stack">
      {used.slice(0, 5).map((account) => (
        <NetworkIcon key={account.id} network={account.network} size={24} />
      ))}
      {used.length > 5 && <small>+{used.length - 5}</small>}
    </span>
  );
}

function Queues() {
  const { t, language } = useStudio();
  const query = useQueues();
  const { busy, change } = useChange();
  const [editing, setEditing] = useState<Queue | "new">();
  return (
    <Panel title="queues" help="queuesHelp" add={() => setEditing("new")} addLabel="newQueue">
      <Loading query={query}>
        {(items) =>
          items.length ? (
            <div className="plan-list">
              {items.map((queue) => (
                <article className="plan-entry" key={queue.id} aria-label={queue.name}>
                  <div className="grow">
                    <b dir="auto">{queue.name}</b>
                    <small>
                      {daysLabel(queue.days, language, t)} · {queue.times.join(", ")} · {queue.timezone}
                      {queue.spreadMinutes > 0 &&
                        " · " + t("spreadUpTo").replace("{n}", String(queue.spreadMinutes))}
                    </small>
                    <small>
                      {t("inQueue")} · {queue.scheduled}
                      {queue.nextSlots[0] &&
                        " · " +
                          t("nextFree") +
                          " " +
                          dateLabel(queue.nextSlots[0], language, queue.timezone)}
                    </small>
                  </div>
                  <div className="row">
                    <IconAction label="edit" name={queue.name} act={() => setEditing(queue)}>
                      <Pencil size={16} />
                    </IconAction>
                    <IconAction
                      label="delete"
                      name={queue.name}
                      danger
                      disabled={busy}
                      act={() =>
                        change("delete_queue", { queueId: queue.id }, "deleteQueueConfirm", "removed")
                      }
                    >
                      <Trash2 size={16} />
                    </IconAction>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty icon={<CalendarClock />} title={t("noQueues")} />
          )
        }
      </Loading>
      {editing && (
        <QueueForm
          queue={editing === "new" ? undefined : editing}
          close={() => setEditing(undefined)}
        />
      )}
    </Panel>
  );
}
function QueueForm({ queue, close }: { queue?: Queue; close: () => void }) {
  const { brand, t, refresh } = useStudio();
  const { busy, run } = useAction();
  const [days, setDays] = useState(queue?.days ?? weekdays),
    [times, setTimes] = useState(queue?.times ?? ["20:00"]),
    [zone, setZone] = useState(queue?.timezone ?? brand.timezone);
  return (
    <Modal title={t(queue ? "editQueue" : "newQueue")} close={close}>
      <form
        method="post"
        className="modal-body flow"
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void run(async () => {
            if (!days.length) throw new Error("chooseDays");
            await api("save_queue", {
              brandId: brand.id,
              requestId: requestId(),
              queueId: queue?.id,
              name: values.get("name"),
              timezone: zone,
              days,
              times,
              spreadMinutes: Number(values.get("spread")),
            });
            refresh();
            close();
          });
        }}
      >
        <Group label={t("name")}>
          <input name="name" required maxLength={80} defaultValue={queue?.name} />
        </Group>
        <DayPicker value={days} change={setDays} />
        <TimeList value={times} change={setTimes} />
        <ZoneSelect value={zone} change={setZone} t={t} />
        <Group label={t("spread")}>
          <select name="spread" defaultValue={queue?.spreadMinutes ?? 0}>
            {[...new Set([0, 10, 20, 30, 60, 90, 120, 180, 240, queue?.spreadMinutes ?? 0])]
              .sort((a, b) => a - b)
              .map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes ? t("spreadUpTo").replace("{n}", String(minutes)) : t("spreadNone")}
                </option>
              ))}
          </select>
        </Group>
        <small>{t("spreadHelp")}</small>
        <button className="primary" disabled={busy}>
          {t("save")}
        </button>
      </form>
    </Modal>
  );
}

function Repeating() {
  const { brand, t, language, inspect } = useStudio();
  const query = useQuery<{ items: Recurrence[] }>("list_recurrences", { brandId: brand.id });
  const { busy, change } = useChange();
  return (
    <Panel title="repeating" help="repeatingHelp">
      <Loading query={query}>
        {(items) =>
          items.length ? (
            <div className="plan-list">
              {items.map((item) => {
                const name = item.title || item.text || t("posts");
                return (
                  <article className="plan-entry" key={item.id} aria-label={name}>
                    <div className="grow">
                      <button className="text-btn" onClick={() => inspect(item.postId)}>
                        <span className="truncate" dir="auto">
                          {name}
                        </span>
                      </button>
                      <small>
                        {daysLabel(item.days, language, t)} · {item.time} · {item.timezone} ·{" "}
                        {item.everyWeeks === 1
                          ? t("everyWeek")
                          : t("everyWeeks").replace("{n}", String(item.everyWeeks))}
                        {item.until && " · " + t("repeatUntil") + " " + item.until}
                      </small>
                      {item.nextAt && (
                        <small>
                          {t("nextDate")} · {dateLabel(item.nextAt, language, item.timezone)}
                        </small>
                      )}
                      {item.lastError && <small className="warning">{t(item.lastError)}</small>}
                    </div>
                    <Networks ids={item.accountIds} />
                    <State value={item.state === "active" ? "running" : item.state} />
                    <div className="row">
                      {item.state !== "ended" && (
                        <IconAction
                          label={item.state === "active" ? "pause" : "resume"}
                          name={name}
                          disabled={busy}
                          act={() =>
                            change(
                              "pause_recurrence",
                              { recurrenceId: item.id, paused: item.state === "active" },
                              item.state === "active" ? undefined : "resumeRepeatConfirm",
                            )
                          }
                        >
                          {item.state === "active" ? <Pause size={16} /> : <Play size={16} />}
                        </IconAction>
                      )}
                      <IconAction
                        label="delete"
                        name={name}
                        danger
                        disabled={busy}
                        act={() =>
                          change(
                            "delete_recurrence",
                            { recurrenceId: item.id },
                            "deleteRepeatConfirm",
                            "removed",
                          )
                        }
                      >
                        <Trash2 size={16} />
                      </IconAction>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <Empty icon={<Repeat />} title={t("noRepeating")} detail={t("noRepeatingHelp")} />
          )
        }
      </Loading>
    </Panel>
  );
}

type Feed = {
  id: string;
  name: string;
  url: string;
  template: string;
  accountIds: string[];
  queueId: string | null;
  state: string;
  checkedAt: string | null;
  lastError: string | null;
  posts: number;
};
function Feeds() {
  const { brand, t, language, accounts, navigate } = useStudio();
  const query = useQuery<{ items: Feed[] }>("list_feeds", { brandId: brand.id });
  const queues = useQueues();
  const { busy, change } = useChange();
  const [editing, setEditing] = useState<Feed | "new">();
  return (
    <Panel
      title="feeds"
      help="feedsHelp"
      add={() => (accounts.length ? setEditing("new") : navigate("connections"))}
      addLabel="newFeed"
    >
      <Loading query={query}>
        {(items) =>
          items.length ? (
            <div className="plan-list">
              {items.map((feed) => {
                const queue = queues.data?.items.find((item) => item.id === feed.queueId);
                return (
                  <article className="plan-entry" key={feed.id} aria-label={feed.name}>
                    <div className="grow">
                      <b dir="auto">{feed.name}</b>
                      <small>{feed.url}</small>
                      <small>
                        {feed.queueId
                          ? t("toQueue") + (queue ? " · " + queue.name : "")
                          : t("toDrafts")}{" "}
                        · {t("createdPosts")} {feed.posts}
                        {feed.checkedAt &&
                          " · " +
                            t("lastCheck") +
                            " " +
                            dateLabel(feed.checkedAt, language, brand.timezone)}
                      </small>
                      {feed.lastError && <small className="warning">{t(feed.lastError)}</small>}
                    </div>
                    <Networks ids={feed.accountIds} />
                    <State value={feed.state === "active" ? "running" : feed.state} />
                    <div className="row">
                      <IconAction label="edit" name={feed.name} act={() => setEditing(feed)}>
                        <Pencil size={16} />
                      </IconAction>
                      <IconAction
                        label={feed.state === "active" ? "pause" : "resume"}
                        name={feed.name}
                        disabled={busy}
                        act={() =>
                          change("pause_feed", { feedId: feed.id, paused: feed.state === "active" })
                        }
                      >
                        {feed.state === "active" ? <Pause size={16} /> : <Play size={16} />}
                      </IconAction>
                      <IconAction
                        label="delete"
                        name={feed.name}
                        danger
                        disabled={busy}
                        act={() =>
                          change("delete_feed", { feedId: feed.id }, "deleteFeedConfirm", "removed")
                        }
                      >
                        <Trash2 size={16} />
                      </IconAction>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <Empty icon={<Rss />} title={t("noFeeds")} />
          )
        }
      </Loading>
      {editing && (
        <FeedForm
          feed={editing === "new" ? undefined : editing}
          queues={queues.data?.items ?? []}
          close={() => setEditing(undefined)}
        />
      )}
    </Panel>
  );
}
function FeedForm({ feed, queues, close }: { feed?: Feed; queues: Queue[]; close: () => void }) {
  const { brand, accounts, t, refresh } = useStudio();
  const { busy, run } = useAction();
  const [queueId, setQueueId] = useState(feed?.queueId ?? "");
  return (
    <Modal title={t(feed ? "editFeed" : "newFeed")} close={close}>
      <form
        method="post"
        className="modal-body flow"
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void run(async () => {
            const accountIds = values.getAll("accountIds");
            if (!accountIds.length) throw new Error("chooseAccount");
            await api("save_feed", {
              brandId: brand.id,
              requestId: requestId(),
              feedId: feed?.id,
              name: values.get("name"),
              url: values.get("url"),
              template: values.get("template"),
              accountIds,
              queueId: queueId || undefined,
            });
            refresh();
            close();
          });
        }}
      >
        <Group label={t("name")}>
          <input name="name" required maxLength={80} defaultValue={feed?.name} />
        </Group>
        <Group label={t("feedUrl")}>
          <input
            name="url"
            type="url"
            required
            maxLength={1000}
            placeholder="https://"
            defaultValue={feed?.url}
          />
        </Group>
        <Group label={t("feedTemplate")}>
          <textarea
            name="template"
            required
            rows={3}
            maxLength={2000}
            defaultValue={feed?.template ?? "{title}\n\n{link}"}
          />
        </Group>
        <small>{t("feedTemplateHelp")}</small>
        <fieldset className="choice-stack plain-set">
          <legend>{t("accounts")}</legend>
          {accounts.map((account) => (
            <label className="check" key={account.id}>
              <input
                type="checkbox"
                name="accountIds"
                value={account.id}
                defaultChecked={feed?.accountIds.includes(account.id)}
              />
              <NetworkIcon network={account.network} size={22} />
              {account.name}
            </label>
          ))}
        </fieldset>
        <Group label={t("feedDestination")}>
          <select value={queueId} onChange={(event) => setQueueId(event.target.value)}>
            <option value="">{t("toDrafts")}</option>
            {queueId && !queues.some((queue) => queue.id === queueId) && (
              <option value={queueId}>{t("toQueue")}</option>
            )}
            {queues.map((queue) => (
              <option key={queue.id} value={queue.id}>
                {t("toQueue")} · {queue.name}
              </option>
            ))}
          </select>
        </Group>
        {queueId && <p className="notice">{t("feedAutoWarning")}</p>}
        <button className="primary" disabled={busy}>
          {t("save")}
        </button>
      </form>
    </Modal>
  );
}

function Labels() {
  const { t } = useStudio();
  const query = useLabels();
  const { busy, change } = useChange();
  const [editing, setEditing] = useState<LabelRow | "new">();
  return (
    <Panel title="labels" help="labelsHelp" add={() => setEditing("new")} addLabel="newLabel">
      <Loading query={query}>
        {(items) =>
          items.length ? (
            <div className="plan-list">
              {items.map((label) => (
                <article className="plan-entry" key={label.id} aria-label={label.name}>
                  <div className="grow">
                    <LabelChip label={label} />
                    <small>
                      {t("posts")} · {label.posts}
                    </small>
                  </div>
                  <div className="row">
                    <IconAction label="edit" name={label.name} act={() => setEditing(label)}>
                      <Pencil size={16} />
                    </IconAction>
                    <IconAction
                      label="delete"
                      name={label.name}
                      danger
                      disabled={busy}
                      act={() =>
                        change("delete_label", { labelId: label.id }, "deleteLabelConfirm", "removed")
                      }
                    >
                      <Trash2 size={16} />
                    </IconAction>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty icon={<Tag />} title={t("noLabels")} />
          )
        }
      </Loading>
      {editing && (
        <LabelForm
          label={editing === "new" ? undefined : editing}
          close={() => setEditing(undefined)}
        />
      )}
    </Panel>
  );
}

type Hook = {
  id: string;
  name: string;
  format: string;
  host: string;
  events: string[];
  active: boolean;
  lastSentAt: string | null;
  lastError: string | null;
  pending: number;
};
function Hooks() {
  const { brand, t, language } = useStudio();
  const query = useQuery<{ items: Hook[] }>("list_webhooks", { brandId: brand.id });
  const { busy, change } = useChange();
  const [creating, setCreating] = useState(false);
  return (
    <Panel title="webhooks" help="webhooksHelp" add={() => setCreating(true)} addLabel="newWebhook">
      <Loading query={query}>
        {(items) =>
          items.length ? (
            <div className="plan-list">
              {items.map((hook) => (
                <article className="plan-entry" key={hook.id} aria-label={hook.name}>
                  <div className="grow">
                    <b dir="auto">{hook.name}</b>
                    <small>
                      {t("format_" + hook.format)} · {hook.host}
                    </small>
                    <small>{hook.events.map((event) => t(event)).join(" · ")}</small>
                    <small className={hook.lastError ? "warning" : undefined}>
                      {hook.lastError
                        ? t("webhookFailed") +
                          " · " +
                          (hook.lastError.startsWith("http_")
                            ? "HTTP " + hook.lastError.slice(5)
                            : t("noResponse"))
                        : hook.lastSentAt
                          ? t("lastSent") + " " + dateLabel(hook.lastSentAt, language, brand.timezone)
                          : t("neverSent")}
                      {hook.pending > 0 && " · " + t("pending") + " " + hook.pending}
                    </small>
                  </div>
                  <State value={hook.active ? "running" : "paused"} />
                  <div className="row">
                    <IconAction
                      label="sendTest"
                      name={hook.name}
                      disabled={busy || !hook.active}
                      act={() =>
                        change("test_webhook", { webhookId: hook.id }, undefined, "testQueued")
                      }
                    >
                      <Send size={16} />
                    </IconAction>
                    <IconAction
                      label={hook.active ? "pause" : "resume"}
                      name={hook.name}
                      disabled={busy}
                      act={() => change("update_webhook", { webhookId: hook.id, active: !hook.active })}
                    >
                      {hook.active ? <Pause size={16} /> : <Play size={16} />}
                    </IconAction>
                    <IconAction
                      label="delete"
                      name={hook.name}
                      danger
                      disabled={busy}
                      act={() =>
                        change(
                          "delete_webhook",
                          { webhookId: hook.id },
                          "deleteWebhookConfirm",
                          "removed",
                        )
                      }
                    >
                      <Trash2 size={16} />
                    </IconAction>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty icon={<BellRing />} title={t("noWebhooks")} />
          )
        }
      </Loading>
      {creating && <HookForm close={() => setCreating(false)} />}
    </Panel>
  );
}
function HookForm({ close }: { close: () => void }) {
  const { brand, t, refresh, language, notify } = useStudio();
  const { busy, run } = useAction();
  const [secret, setSecret] = useState("");
  return (
    <Modal title={t("newWebhook")} close={close}>
      {secret ? (
        <div className="modal-body flow">
          <p className="notice">{t("webhookSecret")}</p>
          <code className="secret">{secret}</code>
          <div className="actions">
            <button
              className="secondary"
              onClick={() =>
                run(async () => {
                  await navigator.clipboard.writeText(secret);
                  notify(t("copied"));
                })
              }
            >
              <Copy size={16} />
              {t("copy")}
            </button>
            <button className="primary" onClick={close}>
              {t("done")}
            </button>
          </div>
        </div>
      ) : (
        <form
          method="post"
          className="modal-body flow"
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            void run(async () => {
              const events = values.getAll("events");
              if (!events.length) throw new Error("chooseEvents");
              const created = await api<{ secret?: string }>("create_webhook", {
                brandId: brand.id,
                name: values.get("name"),
                url: values.get("url"),
                format: values.get("format"),
                language,
                events,
              }).catch((error) => {
                // It may exist when its answer was lost, so the list must show it.
                refresh();
                throw error;
              });
              refresh();
              if (created.secret) setSecret(created.secret);
              else close();
            });
          }}
        >
          <Group label={t("name")}>
            <input name="name" required maxLength={80} />
          </Group>
          <Group label={t("webhookFormat")}>
            <select name="format" defaultValue="slack">
              {["slack", "discord", "json"].map((item) => (
                <option key={item} value={item}>
                  {t("format_" + item)}
                </option>
              ))}
            </select>
          </Group>
          <Group label={t("webhookUrl")}>
            <input
              name="url"
              type="url"
              required
              maxLength={2000}
              autoComplete="off"
              placeholder="https://"
            />
          </Group>
          <small>{t("webhookUrlHelp")}</small>
          <fieldset className="choice-stack plain-set">
            <legend>{t("webhookEvents")}</legend>
            {alertEvents.map((event) => (
              <label className="check" key={event}>
                <input
                  type="checkbox"
                  name="events"
                  value={event}
                  defaultChecked={event !== "delivery.published"}
                />
                {t(event)}
              </label>
            ))}
          </fieldset>
          <button className="primary" disabled={busy}>
            {t("save")}
          </button>
        </form>
      )}
    </Modal>
  );
}
