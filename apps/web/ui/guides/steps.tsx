"use client";
import { useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  BadgeCheck,
  CircleHelp,
  Globe2,
  KeyRound,
  UserRound,
  Plus,
  ShieldCheck,
  Info,
} from "lucide-react";
import type { NetworkSetup, SetupReport } from "../../server/provider-setup";
import { networkLabels, useStudio } from "../common";
import { BrandForm } from "../auth";
import { CheckRow, CopyField, Outbound, ReviewButton, useText } from "./controls";
import { InstagramInstructions } from "./instagram";
import type { GuideContent } from "./networks";

type Props = { report: SetupReport; item: NetworkSetup; content: GuideContent };
const deployDocs = "https://github.com/loropost/loropost/blob/main/docs/railway.md";
const policiesDocs = "https://github.com/loropost/loropost/blob/main/docs/operator-policies.md";

export function IntroStep({ report, item, content }: Props) {
  const text = useText();
  const local = item.network === "youtube";
  const media = item.network === "instagram";
  return (
    <div className="guide-stack">
      <p className="guide-lead">{content.intro}</p>
      <div className="guide-requirements">
        <article>
          <span>
            <UserRound size={20} />
          </span>
          <div>
            <h4>{content.account}</h4>
            <p>{content.accountHint}</p>
            {media && (
              <details className="ig-preview">
                <summary>
                  {text("How to switch to a professional account", "Cómo cambiar a cuenta profesional")}
                </summary>
                <InstagramInstructions />
              </details>
            )}
          </div>
        </article>
        <article>
          <span>
            <KeyRound size={20} />
          </span>
          <div>
            <h4>{text("Access to the developer console", "Acceso a la consola de desarrollo")}</h4>
            <p>{content.access}</p>
          </div>
        </article>
        <article>
          <span>
            <Globe2 size={20} />
          </span>
          <div>
            <h4>{text("Your dashboard address", "La dirección de tu panel")}</h4>
            <p className="guide-origin">{report.app}</p>
            <p>
              {report.https
                ? text(
                    "We’ll use this address to send you back to LoroPost after sign-in.",
                    "Usaremos esta dirección para devolverte a LoroPost después de iniciar sesión.",
                  )
                : local
                  ? text(
                      "Google allows a loopback address for local testing. Use public HTTPS when going live.",
                      "Google admite una dirección local de bucle invertido para probar. En producción, usa HTTPS público.",
                    )
                  : text(
                      "Set APP_URL to your public HTTPS dashboard and restart Web and Worker before registering URLs. You can explore the guide now.",
                      "Configura APP_URL con la dirección HTTPS pública de tu panel y reinicia Web y Worker antes de registrar las URL. Puedes recorrer la guía ahora.",
                    )}
            </p>
            {!report.https && (
              <Outbound href={deployDocs}>{text("Set up HTTPS", "Configurar HTTPS")}</Outbound>
            )}
          </div>
        </article>
      </div>
      {media && !report.storageHttps && (
        <div className="guide-hint caution">
          <Info size={18} />
          <p>
            {text(
              "For Instagram publishing, set S3_PUBLIC_ENDPOINT to a reachable HTTPS endpoint for signed media URLs. Keep the bucket private.",
              "Para publicar en Instagram, configura S3_PUBLIC_ENDPOINT con un dominio HTTPS accesible para las URL firmadas. Mantén el bucket privado.",
            )}
          </p>
        </div>
      )}
      <div className="guide-hint">
        <ShieldCheck size={18} />
        <p>
          {text(
            "You’ll set up the app once per installation. Each real account will still ask for your permission.",
            "Solo tienes que configurar la aplicación una vez por instalación. Cada cuenta real te pedirá autorización por separado.",
          )}
        </p>
      </div>
    </div>
  );
}

export function ConsoleStep({ content }: { content: GuideContent }) {
  const text = useText();
  return (
    <div className="guide-stack">
      <div className="guide-console">
        <div>
          <h4>{content.console.label}</h4>
          <p>
            {text(
              "Opens in a new tab. Your place here is saved.",
              "Se abre en otra pestaña. Tu avance se guarda aquí.",
            )}
          </p>
        </div>
        <Outbound href={content.console.href} button>
          {text("Open console", "Abrir consola")}
        </Outbound>
      </div>
      <ol className="guide-tasks">
        {content.tasks.map((task, i) => (
          <li key={i}>
            <span>{i + 1}</span>
            <div>
              <h4>{task.title}</h4>
              <p>{task.body}</p>
              {task.links && (
                <div className="guide-links">
                  {task.links.map((link) => (
                    <Outbound key={link.href} href={link.href}>
                      {link.label}
                    </Outbound>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      <details className="guide-tip">
        <summary>
          <CircleHelp size={17} />
          {text("Where do I find the public policies?", "¿Dónde encuentro las políticas públicas?")}
        </summary>
        <p>
          {text(
            "Use the privacy, terms and deletion pages published by the operator of this installation. The public homepage alone is insufficient.",
            "Usa las páginas de privacidad, condiciones y eliminación de datos del operador de esta instalación. La portada por sí sola es insuficiente.",
          )}
        </p>
        <Outbound href={policiesDocs}>{text("Operator checklist", "Guía del operador")}</Outbound>
      </details>
    </div>
  );
}

export function CallbackStep({ report, item, content }: Props) {
  const text = useText();
  const links = [
    { name: text("Privacy", "Privacidad"), url: report.policy.privacy },
    { name: text("Terms", "Condiciones"), url: report.policy.terms },
    { name: text("Deletion", "Eliminación"), url: report.policy.deletion },
  ];
  return (
    <div className="guide-stack">
      <p>{content.oauth}</p>
      {!report.https && item.network !== "youtube" && (
        <div className="guide-hint caution">
          <Info size={18} />
          <p>
            {text(
              "This is a local preview. Set your public HTTPS APP_URL before copying these addresses into the console.",
              "Vista previa local. Configura APP_URL con tu dirección HTTPS pública antes de registrar estas direcciones en la consola.",
            )}
          </p>
        </div>
      )}
      <div className="guide-fields">
        <CopyField
          title={text("OAuth redirect URI", "URI de redirección de OAuth")}
          value={item.callback}
        />
        {item.webhook && (
          <CopyField
            title={
              item.network === "tiktok"
                ? text("Webhook URL", "URL del webhook")
                : text("Deauthorization and deletion URL", "URL de desautorización y eliminación")
            }
            value={item.webhook}
            detail={content.webhook}
          />
        )}
      </div>
      <div className="guide-section">
        <h4>{text("Requested permissions", "Permisos solicitados")}</h4>
        <p>{content.scopeHelp}</p>
        <div className="guide-scopes">
          {item.scopes.map((scope) => (
            <CopyField key={scope} title={scope} value={scope} compact />
          ))}
        </div>
      </div>
      <details className="guide-tip">
        <summary>
          <CircleHelp size={17} />
          {text("Policies and public URLs", "Políticas y direcciones públicas")}
        </summary>
        {links.map((entry) =>
          entry.url ? (
            <CopyField key={entry.name} title={entry.name} value={entry.url} compact />
          ) : (
            <p key={entry.name}>
              {entry.name} · {text("Not configured", "Sin configurar")}
            </p>
          ),
        )}
        <Outbound href={policiesDocs}>
          {text("Configure your policies", "Configurar las políticas")}
        </Outbound>
      </details>
      <Outbound href={content.console.href}>{content.console.label}</Outbound>
    </div>
  );
}

export function AuthorizeStep({
  item,
  report,
  content,
  go,
  connect,
  busy,
  recheck,
  checking,
}: Props & {
  go: (step: number) => void;
  busy: boolean;
  checking: boolean;
  recheck: () => void;
  connect: (brandId: string) => Promise<void>;
}) {
  const { brand, brands, t, refresh } = useStudio();
  const text = useText();
  const [creating, setCreating] = useState(false);
  const [lastTarget, setTarget] = useState("");
  const live = brands.filter((value) => !value.simulated);
  const target =
    live.find((value) => value.id === (lastTarget || brand.id)) ??
    (!lastTarget && live.length === 1 ? live[0] : undefined);
  const name = networkLabels[item.network];
  const webReady = item.enabled && item.clientId && item.clientSecret;
  const youtube = item.network === "youtube";
  if (creating)
    return (
      <div className="guide-stack">
        <p>
          {text(
            "Create a separate brand for real accounts. Your simulated posts stay in the demo.",
            "Crea una marca independiente para cuentas reales. Las publicaciones simuladas se quedan en la demo.",
          )}
        </p>
        <BrandForm
          t={t}
          demoEnabled={false}
          close={() => setCreating(false)}
          done={(id) => {
            setCreating(false);
            setTarget(id);
            refresh();
          }}
        />
      </div>
    );
  return (
    <div className="guide-stack">
      <p>{content.authorize}</p>
      {item.authorizedCount > 0 && (
        <div className="guide-hint">
          <BadgeCheck size={20} />
          <p>
            {text(
              "A real account has already authorized this integration. Review its permissions in Connections or link another account.",
              "Ya hay una cuenta real vinculada. Revisa sus permisos en Conexiones o añade otra cuenta.",
            )}
          </p>
        </div>
      )}
      {item.reconnectCount > 0 && (
        <div className="guide-hint caution">
          <Info size={18} />
          <p>
            {text(
              "At least one account needs to reconnect. Use Reconnect on its row to restore access.",
              "Hay alguna cuenta que requiere volver a conectar. Usa Volver a conectar en su fila para recuperar el acceso.",
            )}
          </p>
        </div>
      )}
      <div className="guide-results">
        <CheckRow
          ready={report.https || youtube}
          title={text("Dashboard URL", "Dirección del panel")}
          detail={
            report.https || youtube
              ? report.app
              : text(
                  "Set APP_URL to a public HTTPS address.",
                  "Configura APP_URL con una dirección HTTPS pública.",
                )
          }
        />
        <CheckRow
          ready={webReady}
          title={text("Web configuration", "Configuración de Web")}
          detail={
            !webReady
              ? text(
                  "Check both credentials and LIVE_PROVIDERS, then deploy.",
                  "Revisa las dos credenciales y LIVE_PROVIDERS. Después, despliega los cambios.",
                )
              : undefined
          }
        />
        {youtube && (
          <CheckRow
            ready={report.policy.consent}
            title={text("Operator policies accepted", "Políticas del operador aceptadas")}
            detail={
              !report.policy.privacy || !report.policy.terms
                ? text(
                    "Publish the privacy and terms pages, then configure both HTTPS links on Web.",
                    "Publica la política de privacidad y las condiciones y configura ambas direcciones HTTPS en Web.",
                  )
                : !report.policy.consent
                  ? text(
                      "Review the current policies here before continuing to Google. You can stay signed in.",
                      "Revisa aquí las políticas vigentes antes de pasar a Google. Puedes mantener la sesión abierta.",
                    )
                  : undefined
            }
          />
        )}
        <CheckRow
          ready={item.workerReady}
          title={text("Worker configuration", "Configuración del publicador")}
          detail={
            !item.workerReady
              ? text(
                  "Check the provider variables on every Worker before scheduling.",
                  "Comprueba las variables en todos los publicadores antes de programar.",
                )
              : item.deliveryEnabled
                ? text(
                    "Local deliveries enabled. Review the queue before any test.",
                    "Envíos locales activos. Revisa la cola antes de hacer pruebas.",
                  )
                : text(
                    "Deliveries paused. You can still authorize an account.",
                    "Envíos pausados. Puedes autorizar una cuenta igualmente.",
                  )
          }
        />
        <CheckRow
          ready={item.authorizedCount > 0}
          title={text("Account authorization", "Autorización de cuenta")}
          detail={
            !item.authorizedCount
              ? text(
                  "The provider verifies the credentials when you connect.",
                  "El proveedor verifica las credenciales al conectar.",
                )
              : undefined
          }
        />
      </div>
      {!item.canAuthorize && !item.needsConsent && (
        <div className="guide-links">
          <button
            type="button"
            className="text-btn"
            onClick={() => go(!report.https && !youtube ? 1 : 4)}
          >
            {text("Review missing settings", "Revisar lo que falta")} <ArrowRight size={15} />
          </button>
          <ReviewButton busy={checking} recheck={recheck} />
        </div>
      )}
      {(item.canAuthorize || item.needsConsent) && (
        <div className="guide-section">
          {live.length > 0 && (
            <label className="field">
              <span>{text("Connect to this brand", "Conectar a esta marca")}</span>
              <select value={target?.id ?? ""} onChange={(event) => setTarget(event.target.value)}>
                <option value="" disabled>
                  {text("Choose a live brand", "Elige una marca real")}
                </option>
                {live.map((value) => (
                  <option value={value.id} key={value.id}>
                    {value.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="guide-links">
            {target && (
              <button
                className="primary"
                type="button"
                disabled={busy || checking}
                onClick={() => void connect(target.id)}
              >
                {item.needsConsent
                  ? text("Review policies", "Revisar políticas")
                  : t("connect") + " " + name}
                <ArrowUpRight size={16} />
              </button>
            )}
            <button
              className={live.length ? "text-btn" : "primary"}
              type="button"
              onClick={() => setCreating(true)}
              disabled={busy}
            >
              <Plus size={16} />
              {text("Create a live brand", "Crear una marca real")}
            </button>
          </div>
          <p>
            {text(
              "No post is sent. Review the account and approve the connection on your return.",
              "No se envía ninguna publicación. Cuando vuelvas, revisa la cuenta y confirma la conexión.",
            )}
          </p>
        </div>
      )}
      <details className="guide-tip">
        <summary>
          <CircleHelp size={17} />
          {text("Trouble signing in?", "¿Problemas para conectar?")}
        </summary>
        <p>{content.trouble}</p>
        {content.troubleLink && (
          <Outbound href={content.troubleLink.href}>{content.troubleLink.label}</Outbound>
        )}
        <p>
          {text(
            "For a redirect mismatch, compare the full URI including the protocol and any trailing slash.",
            "Si falla la redirección, compara la URI completa, incluido el protocolo y la barra final.",
          )}
        </p>
        <button type="button" onClick={() => go(3)} className="text-btn">
          {text("Review URLs", "Revisar direcciones")} <ArrowRight size={15} />
        </button>
      </details>
    </div>
  );
}
