import 'multer'
import { Logger, Injectable, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  CopyObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';

@Injectable()
export class S3Service {
  private readonly logger = new Logger();
  private readonly bucket: string;
  constructor(
    @Inject('S3_CLIENT') private readonly s3Client: S3Client,
    private readonly configService: ConfigService,
  ) {
    this.bucket =
      this.configService.get<string>('AWS_S3_BUCKET') ?? 'default-bucket-name';
  }

  /** Is this the address of a file in our own storage (uploaded photos and Saveful's standard pictures)? */
  isOwn(url: string): boolean {
    return url.startsWith(`https://${this.bucket}.s3.${this.configService.get('AWS_REGION')}.amazonaws.com/`);
  }

  async uploadFile(file: Express.Multer.File, folder: string): Promise<string> {
    const fileExt = file.originalname.split('.').pop();
    const key = `${folder}/${randomUUID()}.${fileExt}`;

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
      }),
    );

    return `https://${this.bucket}.s3.${this.configService.get('AWS_REGION')}.amazonaws.com/${key}`;
  }

  async createPresignedPut(folder: string, contentType: string, ext: string) {
    const key = `${folder}/${randomUUID()}.${ext}`;
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(this.s3Client, command, { expiresIn: 300 });
    const url = `https://${this.bucket}.s3.${this.configService.get('AWS_REGION')}.amazonaws.com/${key}`;
    return { uploadUrl, url };
  }

  /** Short-lived read link for a private object (Savers S11c issue photos). */
  async createPresignedGet(key: string, expiresIn = 900): Promise<string> {
    return getSignedUrl(this.s3Client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn });
  }

  /**
   * Upload link for one private object (Sell More documents). The type and exact size are part of the signature, so a
   * bigger or different upload is refused by S3. The public URL is never returned.
   */
  async createPrivatePut(key: string, contentType: string, sizeBytes: number): Promise<string> {
    const command = new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: sizeBytes });
    return getSignedUrl(this.s3Client, command, { expiresIn: 300, signableHeaders: new Set(['content-type', 'content-length']) });
  }

  /** Read link with a neutral file name, so the address never tells who uploaded it. */
  async createPrivateGet(key: string, filename: string, contentType: string, expiresIn = 900): Promise<string> {
    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key, ResponseContentType: contentType, ResponseContentDisposition: `inline; filename="${filename}"` });
    return getSignedUrl(this.s3Client, command, { expiresIn });
  }

  /** Copies to a key nobody has an upload link for, so a checked file can't be swapped afterwards. */
  async copyKey(from: string, to: string): Promise<void> {
    await this.s3Client.send(new CopyObjectCommand({ Bucket: this.bucket, CopySource: `${this.bucket}/${encodeURI(from)}`, Key: to }));
  }

  /** Size and first bytes of an object; null when it was never uploaded. */
  async inspect(key: string, bytes = 16): Promise<{ sizeBytes: number; start: Buffer } | null> {
    try {
      const head = await this.s3Client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      const sizeBytes = head.ContentLength ?? 0;
      if (!sizeBytes) return { sizeBytes: 0, start: Buffer.alloc(0) };
      const part = await this.s3Client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=0-${bytes - 1}` }));
      return { sizeBytes, start: Buffer.from((await part.Body?.transformToByteArray()) ?? []) };
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }

  /** Deletes one object by key (S3 deletes are idempotent: a missing key is not an error). */
  async deleteKey(key: string): Promise<void> {
    await this.s3Client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async deleteFile(fileUrl: string): Promise<void> {
    try {
      const urlParts = fileUrl.split('/');
      const key = urlParts.slice(3).join('/');

      await this.s3Client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error: any) {
      this.logger.error(`Failed to delete file from S3: ${error.message}`);
      throw error;
    }
  }
}
