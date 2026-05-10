import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";

import { getAdminFirestore } from "@/lib/firebase-admin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const secret = request.headers.get("x-worker-secret");
    const expectedSecret = process.env.WORKER_SECRET;
    if (!expectedSecret || secret !== expectedSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const db = getAdminFirestore();
    const cutoff = Timestamp.fromMillis(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const snapshot = await db
      .collectionGroup("strategyJobs")
      .where("updatedAt", "<", cutoff)
      .where("status", "in", ["complete", "failed"])
      .limit(400)
      .get();

    const batch = db.batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();

    return NextResponse.json({ deleted: snapshot.size });
  } catch (error) {
    console.error("[api/jobs/sweep] error:", error);
    return NextResponse.json({ error: "Sweep failed" }, { status: 500 });
  }
}
