import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type {
  AuthenticatedUser,
  CreateScanRequest,
  Identification,
  Problem,
  ScanRecord,
  ScanRepository,
  ScanStatus,
  StoredImage,
  VisionIdentification,
} from "./types.js";

interface ScanRow {
  id: string;
  user_id: string;
  image_key: string;
  capture: CreateScanRequest["capture"];
  status: ScanStatus;
  error?: Problem | null;
  identifications: Array<{ payload: VisionIdentification }> | null;
}

const mediaTypes: Record<string, StoredImage["mediaType"]> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
};

export class SupabaseScanRepository implements ScanRepository {
  constructor(
    private readonly url: string,
    private readonly publishableKey: string,
    private readonly bucket: string,
  ) {}

  private client(user: AuthenticatedUser): SupabaseClient {
    return createClient(this.url, this.publishableKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: { headers: { Authorization: `Bearer ${user.token}` } },
    });
  }

  async create(
    user: AuthenticatedUser,
    request: CreateScanRequest,
  ): Promise<ScanRecord> {
    const client = this.client(user);
    const { error: userError } = await client
      .from("users")
      .upsert({ id: user.id });
    if (userError) throw userError;

    const { data, error } = await client
      .from("scans")
      .insert({
        user_id: user.id,
        image_key: request.image_ref,
        capture: request.capture,
        status: "processing",
      })
      .select("id,user_id,image_key,capture,status")
      .single();
    if (error) throw error;
    return this.rowToRecord(data as ScanRow);
  }

  async find(user: AuthenticatedUser, id: string): Promise<ScanRecord | null> {
    const { data, error } = await this.client(user)
      .from("scans")
      .select(
        "id,user_id,image_key,capture,status,error,identifications(payload)",
      )
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? this.rowToRecord(data as unknown as ScanRow) : null;
  }

  async loadImage(
    user: AuthenticatedUser,
    imageRef: string,
  ): Promise<StoredImage> {
    const extension = imageRef.split(".").pop()?.toLowerCase() ?? "";
    const mediaType = mediaTypes[extension];
    if (!mediaType) throw new Error("Image must be JPEG, PNG, GIF, or WebP");

    const { data, error } = await this.client(user)
      .storage.from(this.bucket)
      .download(imageRef);
    if (error) throw error;
    return { bytes: new Uint8Array(await data.arrayBuffer()), mediaType };
  }

  async identify(
    user: AuthenticatedUser,
    id: string,
    result: VisionIdentification,
    latencyMs: number,
  ): Promise<ScanRecord> {
    const client = this.client(user);
    const { error: identificationError } = await client
      .from("identifications")
      .insert({
        scan_id: id,
        user_id: user.id,
        payload: result,
        confidence: result.confidence,
      });
    if (identificationError) throw identificationError;

    const { error } = await client
      .from("scans")
      .update({ status: "identified", latency_ms: latencyMs, error: null })
      .eq("id", id);
    if (error) throw error;
    return { ...(await this.requiredFind(user, id)), status: "identified" };
  }

  async fail(
    user: AuthenticatedUser,
    id: string,
    problem: Problem,
    latencyMs: number,
  ): Promise<ScanRecord> {
    const { error } = await this.client(user)
      .from("scans")
      .update({ status: "failed", latency_ms: latencyMs, error: problem })
      .eq("id", id);
    if (error) throw error;
    return {
      ...(await this.requiredFind(user, id)),
      status: "failed",
      failure: problem,
    };
  }

  private async requiredFind(
    user: AuthenticatedUser,
    id: string,
  ): Promise<ScanRecord> {
    const record = await this.find(user, id);
    if (!record) throw new Error("Scan disappeared during processing");
    return record;
  }

  private rowToRecord(row: ScanRow): ScanRecord {
    const payload = row.identifications?.[0]?.payload;
    const identification: Identification | undefined = payload
      ? {
          label: payload.label,
          category: payload.category,
          confidence: payload.confidence,
          alternates: payload.alternates,
          exact_name: payload.exact_name,
          printed_text: payload.printed_text,
          model_codes: payload.model_codes,
          colors: payload.colors,
          materials: payload.materials,
          font_name: payload.font_name,
          font_size: payload.font_size,
          size: payload.size,
          depth: payload.depth,
          visible_attributes: payload.visible_attributes,
        }
      : undefined;
    const failure =
      row.status === "failed" && row.error ? row.error : undefined;
    return {
      id: row.id,
      userId: row.user_id,
      imageRef: row.image_key,
      capture: row.capture,
      status: row.status,
      ...(identification ? { identification } : {}),
      ...(failure ? { failure } : {}),
    };
  }
}
