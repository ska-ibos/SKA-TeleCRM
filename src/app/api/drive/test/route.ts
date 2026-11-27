import { api, ok } from "@/lib/utils/response";
import { apiCtx } from "@/lib/api/context";
import { AppError } from "@/lib/data/types";
import { getDrive } from "@/lib/storage/google-drive";
import { audit } from "@/lib/services/audit.service";

/** Admin: check that the server can sign in to Google and write to the recordings folder. */
export const POST = api(async () => {
  const { store, user } = await apiCtx("settings:write");
  const drive = getDrive();
  if (!drive) throw new AppError(503, "drive_not_configured", "Google Drive is not configured (GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON, GOOGLE_DRIVE_FOLDER_ID)");
  drive.forgetFolders();
  const root = await drive.checkRoot();
  if (!root.isFolder) throw new AppError(400, "drive_misconfigured", `GOOGLE_DRIVE_FOLDER_ID points at "${root.name}", which is not a folder`);
  if (!root.canWrite) throw new AppError(403, "drive_read_only", `The service account can see "${root.name}" but cannot add files. Make it a Content manager of the folder.`);
  if (!root.sharedDrive) throw new AppError(400, "drive_not_shared", `"${root.name}" is in someone's My Drive. Service accounts have no storage there: use a folder on a Shared Drive.`);
  await audit(store, user.memberId, "drive_test", "settings", null, { folder: root.name });
  return ok({ folder: root.name });
}, { limit: 10 });
