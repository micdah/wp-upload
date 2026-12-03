// The icon a media kind shows where there is no picture.

import type { MediaKind } from '../../../../../shared/library-api'
import {
  ArchiveIcon,
  AudioIcon,
  FileIcon,
  ImageIcon,
  PdfIcon,
  VideoIcon,
} from './icons'

export const KIND_ICONS: Readonly<Record<MediaKind, typeof FileIcon>> = {
  image: ImageIcon,
  svg: ImageIcon,
  video: VideoIcon,
  audio: AudioIcon,
  document: PdfIcon,
  archive: ArchiveIcon,
  other: FileIcon,
}
