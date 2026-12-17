// Úkoly ve Firestore přes REST – společné pro web a MCP server.
//
// Proč REST a ne Firestore SDK: id úkolu má 19 číslic (SyncIds) a SDK by ho
// v JavaScriptu vrátilo jako Number, tedy zaokrouhlené. REST nese celá čísla
// jako text. Zápis dělá totéž co telefon (FirestoreRestStore.documentWrite):
// celý dokument + serverUpdatedAt = čas serveru, podle kterého si telefon
// stahuje novinky. Pravidla Firestore pustí jen vlastníka účtu.

import { fieldsToTask, taskToFields } from "./tasks-core.js";

const FIRESTORE = "https://firestore.googleapis.com/v1";

export class CloudError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {object} options
 * @param {string} options.projectId Projekt Firebase.
 * @param {() => Promise<{uid: string, idToken: string}>} options.session Přihlášený uživatel.
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createTaskStore({ projectId, session, fetchImpl = fetch }) {
  const documents = `projects/${projectId}/databases/(default)/documents`;

  async function call(path, body, idToken) {
    const response = await fetchImpl(`${FIRESTORE}/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const message = json?.error?.message ?? `Server odpověděl ${response.status}`;
      throw new CloudError(response.status, message);
    }
    return json;
  }

  return {
    /** Všechny úkoly účtu včetně náhrobků (deleted). */
    async list() {
      const { uid, idToken } = await session();
      const rows = await call(
        `${documents}/users/${uid}:runQuery`,
        { structuredQuery: { from: [{ collectionId: "tasks" }] } },
        idToken
      );
      return (rows ?? [])
        .map((row) => row.document && fieldsToTask(row.document.fields))
        .filter(Boolean);
    },

    /** Zapíše celé úkoly (nové, změněné i náhrobky) v jedné dávce. */
    async save(...tasks) {
      if (!tasks.length) return;
      const { uid, idToken } = await session();
      const writes = tasks.map((task) => ({
        update: { name: `${documents}/users/${uid}/tasks/${task.id}`, fields: taskToFields(task) },
        updateTransforms: [{ fieldPath: "serverUpdatedAt", setToServerValue: "REQUEST_TIME" }]
      }));
      await call(`${documents}:commit`, { writes }, idToken);
    }
  };
}
