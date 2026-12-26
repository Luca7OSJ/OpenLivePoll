import { createContext, useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { IconChartBar, IconAlertCircle, IconLoader2, IconTextSize, IconCursorText, IconTypography, IconBolt, IconMessages, IconAdjustmentsHorizontal, IconListNumbers, IconHash, IconChartDots3, IconChartScatter, IconKeyboard, IconPhoto, IconMapPin, IconForms, IconQrcode, IconVideo, IconLayoutColumns, IconTrophy, IconUsersGroup } from "@tabler/icons-react";
import type { SlideType } from "../shared/model";
import { defaultAppName, type SignInProvider } from "../shared/site";

export interface SiteConfig { name: string; source: string; legal: string; contact: string; analytics: string; signIn: SignInProvider[] }
export const defaultSiteConfig: SiteConfig = { name: defaultAppName, source: "", legal: "", contact: "", analytics: "", signIn: [] };
export const SiteContext = createContext<SiteConfig>(defaultSiteConfig);
export const useSite = () => useContext(SiteContext);

export function Brand({ to = "/" }: { to?: string }) {
  const { name } = useSite();
  return <Link to={to} className="brand"><IconChartBar className="brand-icon" size={23} stroke={2} aria-hidden="true" /><span>{name}</span></Link>;
}

export const slideDetails = {
  text: { label: "Textfolie", Icon: IconTypography },
  image: { label: "Bildfolie", Icon: IconPhoto },
  video: { label: "Videofolie", Icon: IconVideo },
  instructions: { label: "Teilnahmefolie", Icon: IconQrcode },
  compare: { label: "Vergleichsfolie", Icon: IconLayoutColumns },
  choice: { label: "Abstimmung", Icon: IconChartBar },
  cloud: { label: "Wortwolke", Icon: IconTextSize },
  open: { label: "Freitext", Icon: IconCursorText },
  form: { label: "Kurzformular", Icon: IconForms },
  scale: { label: "Skala", Icon: IconAdjustmentsHorizontal },
  ranking: { label: "Rangfolge", Icon: IconListNumbers },
  points: { label: "100 Punkte", Icon: IconChartDots3 },
  grid: { label: "2×2-Raster", Icon: IconChartScatter },
  pin: { label: "Bild markieren", Icon: IconMapPin },
  guess: { label: "Zahl schätzen", Icon: IconHash },
  "quiz-lobby": { label: "Quiz-Lobby", Icon: IconUsersGroup },
  quiz: { label: "Quiz", Icon: IconBolt },
  "quiz-text": { label: "Quiz mit Texteingabe", Icon: IconKeyboard },
  leaderboard: { label: "Quiz-Rangliste", Icon: IconTrophy },
  qa: { label: "Q&A", Icon: IconMessages },
};

export function SlideIcon({ type, size = 17 }: { type: SlideType; size?: number }) {
  const { Icon } = slideDetails[type];
  return <Icon size={size} aria-hidden="true" />;
}

export function ErrorText({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p className="feedback error" role="alert"><IconAlertCircle size={18} aria-hidden="true" /> {children}</p>;
}

export function Loading({ label = "Wird geladen …" }: { label?: string }) {
  return <div className="loading" role="status"><IconLoader2 size={21} aria-hidden="true" /> {label}</div>;
}
