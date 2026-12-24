"use client";
import { useState } from "react";
import { LockKeyhole, Server, ShieldCheck } from "lucide-react";
import type { NetworkSetup, SetupReport } from "../../server/provider-setup";
import type { GuideContent } from "./networks";
import { CheckRow, CopyField, Outbound, ReviewButton, useText } from "./controls";

type Props = {
  report: SetupReport;
  item: NetworkSetup;
  content: GuideContent;
  busy: boolean;
  recheck: () => void;
};
export function ServerStep({ report, item, content, busy, recheck }: Props) {
  const text = useText();
  const [host, setHost] = useState<"railway" | "compose" | "other">(
    report.railway ? "railway" : "compose",
  );
  const prefix = item.shared ? "INSTAGRAM" : item.network.toUpperCase();
  const pages = item.network === "facebook";
  const next = [...new Set([...report.live, item.network])].join(",");
  const youtube = item.network === "youtube";
  const keyRows = [
    { label: content.idName, key: prefix + "_CLIENT_ID", ready: item.clientId },
    { label: content.secretName, key: prefix + "_CLIENT_SECRET", ready: item.clientSecret },
    ...(item.unified || pages
      ? [
          {
            label: text("Configuration ID", "ID de configuración"),
            key: pages ? "FACEBOOK_CONFIG_ID" : "INSTAGRAM_CONFIG_ID",
            ready: item.configPresent,
          },
        ]
      : []),
  ];
  return (
    <div className="guide-stack">
      <p>{content.findKeys}</p>
      <div className="guide-hosts" role="group" aria-label={text("Hosting", "Alojamiento")}>
        {(["railway", "compose", "other"] as const).map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={host === value}
            onClick={() => setHost(value)}
          >
            {value === "railway"
              ? "Railway"
              : value === "compose"
                ? "Docker Compose"
                : text("Other", "Otro")}
          </button>
        ))}
      </div>
      <div className="guide-hint">
        <Server size={18} />
        <div>
          {host === "railway" ? (
            <>
              <p>
                {text(
                  "Open Web → Variables in your project and add each name below with its value. Repeat in Worker. Seal the secret in each service and deploy both together.",
                  "En tu proyecto, ve a Web → Variables y añade cada nombre con su valor. Repite en Worker. Sella el secreto en ambos servicios y despliega los dos juntos.",
                )}
              </p>
              <div className="guide-links">
                <Outbound href="https://railway.com/dashboard">
                  {text("Open Railway", "Abrir Railway")}
                </Outbound>
                <Outbound href="https://docs.railway.com/variables#sealed-variables">
                  {text("How to seal a variable", "Cómo sellar una variable")}
                </Outbound>
              </div>
            </>
          ) : host === "compose" ? (
            <p>
              {text(
                "Edit the private .env file in the project root. Find each name below and put the value after =. Keep one line per name. Save and recreate the services with pnpm run up.",
                "Edita el archivo privado .env en la raíz del proyecto. Busca cada nombre y escribe su valor después de =. Deja una línea por variable. Guarda y recrea los servicios con pnpm run up.",
              )}
            </p>
          ) : (
            <p>
              {text(
                "Set these variables in the secret store used by the web and worker processes. Restart both with the same configuration.",
                "Guarda las variables en el gestor de secretos que usan la web y el publicador. Reinicia ambos con la misma configuración.",
              )}
            </p>
          )}
        </div>
      </div>
      <div className="guide-section">
        <h4>
          {item.unified || pages
            ? text("1. Match the three settings", "1. Asigna los tres valores")
            : text("1. Match the two credentials", "1. Asigna las dos credenciales")}
        </h4>
        <p>
          {text(
            "Copy the variable names here. Paste each value directly in your server’s settings.",
            "Aquí puedes copiar los nombres de las variables. Pega cada valor directamente en la configuración del servidor.",
          )}
        </p>
        {pages && (
          <div className="guide-hint">
            <LockKeyhole size={17} />
            <div>
              <p>
                {text(
                  "One Meta app with Instagram Unified Login? Keep the Instagram credentials, leave FACEBOOK_CLIENT_ID and FACEBOOK_CLIENT_SECRET empty, and set FACEBOOK_USE_INSTAGRAM_APP=true with a different Page configuration ID. Otherwise use separate credentials.",
                  "¿Compartes la aplicación con Instagram Unified Login? Conserva sus credenciales, deja FACEBOOK_CLIENT_ID y FACEBOOK_CLIENT_SECRET vacíos y define FACEBOOK_USE_INSTAGRAM_APP=true con un ID de configuración distinto para páginas. Para aplicaciones distintas, usa credenciales propias.",
                )}
              </p>
              {item.shared && (
                <strong>{text("Using the shared Meta app", "Aplicación de Meta compartida")}</strong>
              )}
            </div>
          </div>
        )}
        {keyRows.map((row) => (
          <CopyField
            key={row.key}
            title={row.label}
            value={row.key}
            compact
            detail={
              row.ready
                ? text("Present on Web", "Presente en Web")
                : pages && row.key === "FACEBOOK_CONFIG_ID" && item.clientId && item.clientSecret
                  ? text("Using standard Facebook Login", "Inicio de sesión clásico de Facebook")
                  : text("Pending on Web", "Pendiente en Web")
            }
          />
        ))}
        <small className="guide-note">
          <LockKeyhole size={15} />
          {text(
            "LoroPost never displays your secret. Keep it out of chat, Git and browser code.",
            "LoroPost nunca muestra el secreto. Mantenlo fuera del chat, de Git y del código del navegador.",
          )}
        </small>
      </div>
      {item.network !== "tiktok" && (
        <div className="guide-section">
          <h4>{text("Optional on Web and Worker", "Opcional en Web y Worker")}</h4>
          <p>
            {item.network === "linkedin"
              ? text(
                  "Set it to true only after LinkedIn approves the Community Management API. Reconnect to choose a Page.",
                  "Actívalo con true solo cuando LinkedIn apruebe Community Management API. Reconecta para elegir una página.",
                )
              : text(
                  "To publish first comments, add the comment permission to the provider app, list the network here and reconnect.",
                  "Para publicar primeros comentarios, añade el permiso en la aplicación, incluye la red aquí y reconecta la cuenta.",
                )}
          </p>
          <CopyField
            title={
              item.network === "linkedin"
                ? text("Company Pages", "Páginas de empresa")
                : text("First comments", "Primeros comentarios")
            }
            value={item.network === "linkedin" ? "LINKEDIN_PAGES" : "ENGAGEMENT_PROVIDERS"}
            compact
          />
        </div>
      )}
      {youtube && (
        <div className="guide-section">
          <h4>{text("Operator pages on Web", "Páginas del operador en Web")}</h4>
          <p>
            {text(
              "Use your installation’s public HTTPS pages. When the text changes, update POLICY_VERSION. The owner can review the new version from Connections.",
              "Usa las páginas HTTPS públicas de tu instalación. Cuando cambie el texto, actualiza POLICY_VERSION. El propietario podrá aceptar la nueva versión desde Conexiones.",
            )}
          </p>
          <CopyField
            title={text("Privacy policy", "Política de privacidad")}
            value="PRIVACY_URL"
            detail={report.policy.privacy || text("Missing", "Pendiente")}
            compact
          />
          <CopyField
            title={text("Terms of use", "Condiciones de uso")}
            value="TERMS_URL"
            detail={report.policy.terms || text("Missing", "Pendiente")}
            compact
          />
        </div>
      )}
      <div className="guide-section">
        <h4>{text("2. Enable the provider", "2. Habilita la red")}</h4>
        <p>
          {text(
            "Update LIVE_PROVIDERS on Web and Worker. This value keeps the providers currently enabled on Web. Compare the worker’s list before saving.",
            "Actualiza LIVE_PROVIDERS en Web y Worker. Este valor conserva las redes activas en Web. Compara la lista del publicador antes de guardar.",
          )}
        </p>
        <CopyField title="LIVE_PROVIDERS" value={next} compact />
        <div className="guide-hint caution">
          <ShieldCheck size={18} />
          <p>
            {report.live.length === 0
              ? text(
                  "Before your first live connection, set DISABLE_DELIVERIES=true on Worker. This pauses all local sends, including demos. Resume only after checking access and the queue.",
                  "Antes de activar tu primera red real, define DISABLE_DELIVERIES=true en Worker. Se pausarán todos los envíos locales, incluidas las demos. Reanúdalos tras revisar los permisos y la cola.",
                )
              : text(
                  "DISABLE_DELIVERIES affects every brand. Check scheduled work before changing it. Connecting an account does not publish anything.",
                  "DISABLE_DELIVERIES afecta a todas las marcas. Revisa la cola antes de cambiarlo. Conectar una cuenta no publica nada.",
                )}
          </p>
        </div>
      </div>
      <div className="guide-section">
        <h4>{text("3. Verify after deploying", "3. Comprueba el despliegue")}</h4>
        <CheckRow
          ready={item.clientId && item.clientSecret}
          title={text("Both credential fields are present", "Ambas credenciales presentes en Web")}
        />
        <CheckRow
          ready={item.enabled}
          title={text("Provider enabled on Web", "Red habilitada en Web")}
        />
        <CheckRow
          ready={item.workerReady}
          title={text("Worker reports this provider", "El publicador reconoce la red")}
          detail={
            !report.workerOnline
              ? text(
                  "No recent worker heartbeat. Check that Worker is running.",
                  "No hay señal reciente. Comprueba que Worker esté en marcha.",
                )
              : undefined
          }
        />
        <p>
          {text(
            "These checks run locally. Only signing in with the provider validates the credentials.",
            "Estas comprobaciones son locales. El proveedor valida las credenciales cuando inicias sesión.",
          )}
        </p>
        <ReviewButton busy={busy} recheck={recheck} />
      </div>
    </div>
  );
}
