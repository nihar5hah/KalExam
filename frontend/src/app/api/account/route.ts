import { getStorage } from "firebase-admin/storage";
import { NextResponse } from "next/server";

import { getAdminAuth, getAdminFirestore } from "@/lib/firebase-admin";
import { countRunningJobs } from "@/lib/firestore/strategy-jobs";
import { getAuthenticatedUid, RequestAuthError } from "@/lib/server/auth";

export const runtime = "nodejs";

export async function DELETE(request: Request): Promise<Response> {
  try {
    const uid = await getAuthenticatedUid(request, true);
    const scope = new URL(request.url).searchParams.get("scope");
    if ((scope !== "account" && scope !== "study") || !uid || uid.includes("/") || uid === "." || uid === "..") {
      return NextResponse.json({ error: "Invalid deletion request." }, { status: 400 });
    }
    if (await countRunningJobs(uid)) {
      return NextResponse.json({ error: "Wait for plan generation to finish before deleting data." }, { status: 409 });
    }

    const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
    if (!bucket) return NextResponse.json({ error: "File storage is unavailable." }, { status: 503 });
    const auth = getAdminAuth();
    const db = getAdminFirestore();
    const user = db.collection("users").doc(uid);

    // Deleting a parent document alone leaves its source and chunk subcollections behind.
    await getStorage(auth.app).bucket(bucket).deleteFiles({ prefix: `users/${uid}/` });
    if (scope === "account") {
      await db.recursiveDelete(user);
      await auth.deleteUser(uid);
    } else {
      for (const name of ["strategyJobs", "strategies", "studySessions"]) {
        await db.recursiveDelete(user.collection(name));
      }
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: "Sign in again to confirm this action." }, { status: error.status });
    }
    return NextResponse.json({ error: "Deletion did not finish. Some data may already be removed. Try again." }, { status: 500 });
  }
}
