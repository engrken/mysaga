import { HeadObjectCommand } from "@aws-sdk/client-s3";
import {
  contentImageObjectKey,
  isContentImageMimeType,
  type ContentImageDraft,
  type ContentImagePurpose
} from "@/lib/content-images";
import { getR2BucketName, getR2Client } from "@/lib/r2";

export type VerifiedContentImage = {
  id: string;
  fileKey: string;
  fileName: string;
  fileType: string;
  fileSize: bigint;
};

export async function verifyContentImageDrafts(
  classId: string,
  teacherId: string,
  purpose: ContentImagePurpose,
  images: ContentImageDraft[]
): Promise<VerifiedContentImage[]> {
  const uniqueIds = new Set<string>();
  const verified: VerifiedContentImage[] = [];
  for (const image of images) {
    if (uniqueIds.has(image.id)) throw new Error("A Content Canvas image was submitted more than once.");
    uniqueIds.add(image.id);
    if (!isContentImageMimeType(image.fileType) || image.sizeBytes <= 0 || image.sizeBytes > 5 * 1024 * 1024) {
      throw new Error("Content Canvas images must be PNG, JPEG, WebP, or GIF files up to 5 MB.");
    }
    const expectedKey = contentImageObjectKey(purpose, classId, teacherId, image.id);
    if (image.fileKey !== expectedKey) {
      throw new Error("A Content Canvas image does not belong to this teacher and class.");
    }
    const object = await getR2Client().send(new HeadObjectCommand({
      Bucket: getR2BucketName(),
      Key: expectedKey
    }));
    if (object.ContentLength !== image.sizeBytes || object.ContentType !== image.fileType) {
      throw new Error("A Content Canvas image could not be verified. Paste or upload it again.");
    }
    verified.push({
      id: image.id,
      fileKey: expectedKey,
      fileName: image.name,
      fileType: image.fileType,
      fileSize: BigInt(image.sizeBytes)
    });
  }
  return verified;
}
