export type ScanStatus =
  | "processing"
  | "identified"
  | "dossier_ready"
  | "failed";

export interface Alternate {
  label: string;
  confidence: number;
}

export type SizeBasis =
  | "printed on package"
  | "known product record"
  | "visual estimate";

export type FontBasis = "printed" | "visual estimate";

export interface SizeFact {
  length: number | null;
  width: number | null;
  height: number | null;
  unit: string | null;
  basis: SizeBasis | null;
}

export interface DepthFact {
  value: number | null;
  unit: string | null;
  basis: SizeBasis | null;
}

export interface FontSizeFact {
  value: number | null;
  unit: string | null;
  basis: FontBasis | null;
}

/** Facts the model may fill only from pixels. Null means not visible. */
export interface VisibleFacts {
  exact_name: string | null;
  printed_text: string[];
  model_codes: string[];
  colors: string[];
  materials: string[];
  font_name: string | null;
  font_size: FontSizeFact | null;
  size: SizeFact | null;
  depth: DepthFact | null;
}

export const EMPTY_VISIBLE_FACTS: VisibleFacts = {
  exact_name: null,
  printed_text: [],
  model_codes: [],
  colors: [],
  materials: [],
  font_name: null,
  font_size: null,
  size: null,
  depth: null,
};

export interface Identification extends Partial<VisibleFacts> {
  label: string;
  category: string;
  confidence: number;
  alternates: Alternate[];
  visible_attributes?: VisibleAttributes;
}

export interface VisibleAttributes {
  colors: string[];
  text_seen: string[];
  materials_guess: string[];
}

export interface VisionIdentification extends VisibleFacts {
  label: string;
  category: string;
  confidence: number;
  alternates: Alternate[];
  visible_attributes: VisibleAttributes;
}

export interface Capture {
  mode: "tap";
  device_model: string;
  focal_length_mm: number;
  timestamp: string;
  location: null | Record<string, never>;
}

export interface CreateScanRequest {
  image_ref: string;
  capture: Capture;
}

export interface Scan {
  scan_id: string;
  status: ScanStatus;
  identification?: Identification;
  failure?: Problem;
  measurement: null | Record<string, never>;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
}

export interface AuthenticatedUser {
  id: string;
  token: string;
}

export interface StoredImage {
  bytes: Uint8Array;
  mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
}

export interface ScanRecord {
  id: string;
  userId: string;
  imageRef: string;
  capture: Capture;
  status: ScanStatus;
  identification?: Identification;
  failure?: Problem;
}

export interface ScanRepository {
  create(
    user: AuthenticatedUser,
    request: CreateScanRequest,
  ): Promise<ScanRecord>;
  /** Local mode stores the JPEG and returns the relative image_ref. */
  storeImage?(user: AuthenticatedUser, bytes: Uint8Array): Promise<string>;
  /**
   * Local mode stores the video plus JPEG frames and returns
   * `{userId}/{uuid}.{mp4|mov|webm}`.
   */
  storeVideo?(
    user: AuthenticatedUser,
    bytes: Uint8Array,
    mediaType: "video/mp4" | "video/quicktime" | "video/webm",
  ): Promise<string>;
  find(user: AuthenticatedUser, id: string): Promise<ScanRecord | null>;
  loadImage(user: AuthenticatedUser, imageRef: string): Promise<StoredImage>;
  /** JPEG refs return one image. Video refs return the stored frames. */
  loadImages?(
    user: AuthenticatedUser,
    imageRef: string,
  ): Promise<StoredImage[]>;
  identify(
    user: AuthenticatedUser,
    id: string,
    result: VisionIdentification,
    latencyMs: number,
  ): Promise<ScanRecord>;
  fail(
    user: AuthenticatedUser,
    id: string,
    problem: Problem,
    latencyMs: number,
  ): Promise<ScanRecord>;
}

export interface Authenticator {
  authenticate(token: string): Promise<AuthenticatedUser | null>;
}

export interface VisionService {
  /** One image, or several frames of one video. One identification either way. */
  identify(images: readonly StoredImage[]): Promise<VisionIdentification>;
}
