import fs from "node:fs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { t } from "@nootion/shared";
import { storeAttachment } from "./attachments.js";
import { fileStore, streamToTemp } from "./files.js";
import { HttpError } from "./http.js";

/** The most files one field takes, and one send. */
const PER_FIELD = 5;
const PER_SEND = 10;

export interface FormFile {
  filename: string;
  mimetype: string;
  /** Where the bytes wait until the row exists. */
  path: string;
}
/** The files of a form, by field id. */
export type FormFiles = Map<string, FormFile[]>;

export const removeFormFiles = (files: FormFiles) => Promise.all([...files.values()].flat().map((f) => fs.promises.rm(f.path, { force: true })));

/**
 * Reads a form sent with files: the JSON answers in the part "input", each file under its field's id. Every file is
 * received, and refused if too large, before anything is written.
 */
export async function readFormUpload(app: FastifyInstance, req: FastifyRequest): Promise<{ input: unknown; files: FormFiles }> {
  const max = app.config.maxUploadMb * 1024 * 1024;
  const tooLarge = () => new HttpError(413, "too_large", t("error.fileTooLarge", { max: app.config.maxUploadMb }));
  const tooMany = () => new HttpError(400, "form_files", t("button.tooManyFiles", { field: PER_FIELD, total: PER_SEND }));
  const store = fileStore(app.config.dataDir);
  const files: FormFiles = new Map();
  let input: unknown = {};
  let count = 0;
  try {
    for await (const part of req.parts({ limits: { files: PER_SEND + 1, fileSize: max } })) {
      if (part.type !== "file") {
        if (part.fieldname === "input") input = JSON.parse(String(part.value));
        continue;
      }
      const list = files.get(part.fieldname) ?? [];
      if (++count > PER_SEND || list.length >= PER_FIELD) throw tooMany();
      const { file } = await streamToTemp(store, part.file, max, tooLarge);
      list.push({ filename: part.filename || "file", mimetype: part.mimetype, path: file });
      files.set(part.fieldname, list);
      if (part.file.truncated) throw tooLarge();
    }
  } catch (err) {
    await removeFormFiles(files);
    if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw tooLarge();
    if (err instanceof SyntaxError) throw new HttpError(400, "bad_request", err.message);
    throw err;
  }
  return { input, files };
}

/** Attaches a waiting file to a row; the file stays, as several columns may take it. */
export async function attachFormFile(app: FastifyInstance, userId: string, rowId: string, file: FormFile): Promise<{ id: string; name: string }> {
  const { attachment } = await storeAttachment(app, {
    pageId: rowId,
    userId,
    file: { filename: file.filename, mimetype: file.mimetype, file: fs.createReadStream(file.path) } as never,
  });
  return { id: attachment.id, name: attachment.filename };
}
