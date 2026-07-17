export type ScanStatus =
  | "processing"
  | "identified"
  | "dossier_ready"
  | "failed";

export interface Alternate {
  label: string;
  confidence: number;
}

export interface Identification {
  label: string;
  category: string;
  confidence: number;
  alternates: Alternate[];
}

export interface VisibleAttributes {
  colors: string[];
  text_seen: string[];
  materials_guess: string[];
}

export interface VisionIdentification extends Identification {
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
}

export interface ScanRepository {
  create(
    user: AuthenticatedUser,
    request: CreateScanRequest,
  ): Promise<ScanRecord>;
  find(user: AuthenticatedUser, id: string): Promise<ScanRecord | null>;
  loadImage(user: AuthenticatedUser, imageRef: string): Promise<StoredImage>;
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
  identify(image: StoredImage): Promise<VisionIdentification>;
}
