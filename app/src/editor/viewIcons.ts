import { FileText, Film, Image, Music, type LucideIcon } from "lucide-react";
import type { FileView } from "./fileView";

export const VIEW_ICONS: Record<FileView, LucideIcon> = { text: FileText, image: Image, video: Film, audio: Music };
