import { archiveName, writeZip } from "@/lib/server/sandbox/archive";
import { download, ownerId, shipErrorResponse } from "@/lib/server/ship/http";
import { keystoreBackup } from "@/lib/server/ship/projects";

type Ctx = { params: Promise<{ gameId: string }> };

/**
 * Backup of the game's Android upload key: the .p12 and its passwords.
 * POST (not GET) so it can't be triggered by a link or prefetch. Owner only.
 */
export async function POST(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { project, keystore } = await keystoreBackup(userId, (await params).gameId);
    const now = new Date();
    const readme = `Upload key for ${project.appName} (${project.packageId})

Keep this file somewhere safe and private (a password manager is ideal).
Every update to the app on Google Play must be signed with this key,
unless Play App Signing is on and you ask Google to reset the upload key.

File:           upload.p12 (PKCS12)
Key alias:      ${keystore.alias}
Store password: ${keystore.password}
Key password:   ${keystore.password}
SHA-256:        ${project.keystoreSha256 ?? "(see keytool -list -v)"}

Android Studio: Build > Generate Signed Bundle > choose this file.
Or create android/keystore.properties next to the project (see README.md).
`;
    const zip = writeZip(
      [
        { path: "upload.p12", dir: false, data: Buffer.from(keystore.p12, "base64"), mtime: now },
        { path: "README.txt", dir: false, data: Buffer.from(readme), mtime: now },
      ],
      `${archiveName(project.appName)}-upload-key`,
    );
    return download(zip, `${archiveName(project.appName)}-upload-key.zip`, "application/zip");
  } catch (error) {
    return shipErrorResponse(error);
  }
}
