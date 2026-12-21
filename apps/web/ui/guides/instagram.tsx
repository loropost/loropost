"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Globe2,
  Monitor,
  Smartphone,
  UserRound,
} from "lucide-react";
import { Modal, NetworkIcon, useStudio } from "../common";
import { useText } from "./controls";
import { instagramInvites } from "./networks";
import "./instagram.css";

const switchUrl = "https://www.instagram.com/accounts/convert_to_professional_account/";
const helpUrl = "https://help.instagram.com/502981923235522/";

export function InstagramInstructions() {
  const text = useText();
  const [mobile, setMobile] = useState(() => window.matchMedia("(max-width: 640px)").matches);
  return (
    <div className="ig-instructions">
      <div className="notice">
        <Globe2 size={18} aria-hidden="true" />
        <span>
          {text(
            "If your profile is private, switching makes it public and accepts all pending follow requests. Review them first.",
            "Si tu perfil es privado, pasará a ser público y se aceptarán todas las solicitudes de seguimiento pendientes. Revísalas antes.",
          )}
        </span>
      </div>
      <div
        className="segmented"
        role="group"
        aria-label={text("Instructions for", "Instrucciones para")}
      >
        <button type="button" aria-pressed={!mobile} onClick={() => setMobile(false)}>
          <Monitor size={16} />
          {text("Browser", "Navegador")}
        </button>
        <button type="button" aria-pressed={mobile} onClick={() => setMobile(true)}>
          <Smartphone size={16} />
          {text("Mobile app", "App móvil")}
        </button>
      </div>
      <ol>
        <li>
          <strong>{text("Check your @username", "Comprueba tu @usuario")}</strong>
          {mobile ? (
            <p>
              {text(
                "In the Instagram app, open your profile → ☰ → Account type and tools → Switch to professional account.",
                "En la app de Instagram, abre tu perfil → ☰ → Tipo de cuenta y herramientas → Cambiar a cuenta profesional.",
              )}
            </p>
          ) : (
            <>
              <p>
                {text(
                  "Sign in with the profile you want to switch. Keep this tab open.",
                  "Entra con el perfil que quieras cambiar. Deja esta pestaña abierta para volver.",
                )}
              </p>
              <a className="secondary" href={switchUrl} target="_blank" rel="noopener noreferrer">
                {text("Open Instagram setup", "Abrir el cambio en Instagram")}{" "}
                <ArrowUpRight size={16} />
              </a>
            </>
          )}
        </li>
        <li>
          <strong>{text("Choose your professional profile", "Elige tu perfil profesional")}</strong>
          <p>
            {mobile
              ? text(
                  "Pick a category, tap Switch to professional account, then choose your account type.",
                  "Elige una categoría, pulsa Cambiar a cuenta profesional y selecciona el tipo de cuenta.",
                )
              : text(
                  "Choose your account type, click Next and pick a category.",
                  "Elige el tipo de cuenta, pulsa Siguiente y selecciona una categoría.",
                )}
          </p>
          <div className="ig-types">
            <span>
              <b>{text("Creator", "Creador")}</b>
              {text("Artists and creators", "Artistas y creadores")}
            </span>
            <span>
              <b>{text("Business", "Empresa")}</b>
              {text("Brands and shops", "Marcas y tiendas")}
            </span>
          </div>
        </li>
        <li>
          <strong>{text("Confirm and come back", "Confirma y vuelve aquí")}</strong>
          <p>
            {text(
              "Finish in Instagram. Once you see Professional dashboard on your profile, you’re ready. Linking a Facebook Page is optional.",
              "Termina en Instagram. Cuando veas el panel para profesionales en tu perfil, ya puedes volver. Vincular una página de Facebook es opcional.",
            )}
          </p>
        </li>
      </ol>
      <details>
        <summary>{text("Can’t find the option?", "¿No encuentras la opción?")}</summary>
        <p>
          {text(
            "On the web, go to More → Settings → Account type and tools → Switch to professional account. If Edit profile opens and you see creator or business tools, you already have a professional account.",
            "En la web, abre Más → Configuración → Tipo de cuenta y herramientas → Cambiar a cuenta profesional. Si ves Editar perfil y herramientas de creador o empresa, tu cuenta ya es profesional.",
          )}
        </p>
        <a className="text-btn" href={helpUrl} target="_blank" rel="noopener noreferrer">
          {text("Instagram Help Center", "Ayuda de Instagram")} <ArrowUpRight size={14} />
        </a>
      </details>
    </div>
  );
}

export function InstagramSetup({
  brandName,
  busy,
  close,
  proceed,
}: {
  brandName: string;
  busy: boolean;
  close: () => void;
  proceed: () => void;
}) {
  const text = useText();
  const { t } = useStudio();
  const [personal, setPersonal] = useState(false);
  const title = text("Connect Instagram", "Conectar Instagram");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest("dialog")?.scrollTo(0, 0);
  }, [personal]);
  return (
    <Modal
      title={title}
      className="ig-assistant"
      close={close}
      heading={
        <div className="ig-heading">
          <NetworkIcon network="instagram" size={40} />
          <div>
            <h2>{title}</h2>
            <small dir="auto">{brandName}</small>
          </div>
        </div>
      }
    >
      <div className="modal-body">
        <div>
          <h3 ref={heading} tabIndex={-1}>
            {personal
              ? text("Switch to a professional account", "Cambia a cuenta profesional")
              : text("What type of account do you have?", "¿Qué tipo de cuenta tienes?")}
          </h3>
          {!personal && (
            <p>
              {text(
                "If you see Professional dashboard on your Instagram profile, it’s already professional.",
                "Si ves el panel para profesionales en tu perfil de Instagram, tu cuenta ya es profesional.",
              )}
            </p>
          )}
        </div>
        {personal ? (
          <InstagramInstructions />
        ) : (
          <div className="ig-choices">
            <button type="button" disabled={busy} onClick={proceed}>
              <span>
                <BadgeCheck size={21} />
              </span>
              <span>
                <strong>{text("Professional", "Profesional")}</strong>
                <small>
                  {text(
                    "Continue to Instagram as a business or creator.",
                    "Continuar a Instagram como empresa o creador.",
                  )}
                </small>
              </span>
              <ArrowUpRight size={18} />
            </button>
            <button type="button" onClick={() => setPersonal(true)}>
              <span>
                <UserRound size={20} />
              </span>
              <span>
                <strong>{text("Personal", "Personal")}</strong>
                <small>
                  {text(
                    "Guide me through the switch to professional.",
                    "Ver cómo cambiar a una cuenta profesional.",
                  )}
                </small>
              </span>
              <ArrowRight size={18} />
            </button>
          </div>
        )}
        <details className="ig-testing">
          <summary>{text("Using a test app?", "¿La aplicación está en pruebas?")}</summary>
          <p>
            {text(
              "Each new profile needs its own tester role. Invite the exact @username in Meta → App roles. In Instagram, check Tester invites with that profile even if there’s no notification.",
              "Cada perfil nuevo necesita su propia invitación. Añade el @usuario en Meta → Roles de la aplicación. Entra con ese perfil en Instagram y revisa Invitaciones para evaluadores aunque no hayas recibido un aviso.",
            )}
          </p>
          <a className="text-btn" href={instagramInvites} target="_blank" rel="noopener noreferrer">
            {text("Check Instagram invites", "Ver invitaciones de Instagram")}{" "}
            <ArrowUpRight size={14} />
          </a>
        </details>
      </div>
      {personal && (
        <footer>
          <button type="button" className="quiet" onClick={() => setPersonal(false)}>
            <ArrowLeft size={16} />
            {t("back")}
          </button>
          <button type="button" className="primary" disabled={busy} onClick={proceed}>
            {text("I’ve switched · Connect", "Ya es profesional · Conectar")} <ArrowUpRight size={16} />
          </button>
        </footer>
      )}
    </Modal>
  );
}
