import { tool, type UIMessageStreamWriter } from "ai";
import type { Session } from "next-auth";
import { z } from "zod";
import { documentHandlersByArtifactKind } from "@/lib/artifacts/server";
import { getDocumentById } from "@/lib/db/queries";
import type { ChatMessage } from "@/lib/types";

type UpdateDocumentProps = {
  session: Session;
  dataStream: UIMessageStreamWriter<ChatMessage>;
  modelId: string;
};

export const updateDocument = ({
  session,
  dataStream,
  modelId,
}: UpdateDocumentProps) =>
  tool({
    description:
      "Full rewrite of an existing artifact. Only use for major changes where most content needs replacing. Prefer editDocument for targeted changes.",
    execute: async ({ id, description }) => {
      const document = await getDocumentById({ id });

      if (!document) {
        return {
          error: "Document not found",
        };
      }

      if (document.user_id !== session.user?.id) {
        return { error: "Forbidden" };
      }

      dataStream.write({
        data: null,
        transient: true,
        type: "data-clear",
      });

      const docKind =
        (document as { kind?: "text" | "code" | "sheet" }).kind ?? "text";

      const documentHandler = documentHandlersByArtifactKind.find(
        (documentHandlerByArtifactKind) =>
          documentHandlerByArtifactKind.kind === docKind
      );

      if (!documentHandler) {
        throw new Error(`No document handler found for kind: ${docKind}`);
      }

      await documentHandler.onUpdateDocument({
        dataStream,
        description,
        document,
        modelId,
        session,
      });

      dataStream.write({ data: null, transient: true, type: "data-finish" });

      return {
        content:
          docKind === "code"
            ? "The script has been updated successfully."
            : "The document has been updated successfully.",
        id,
        kind: docKind,
        title: document.title,
      };
    },
    inputSchema: z.object({
      description: z
        .string()
        .default("Improve the content")
        .describe("The description of changes that need to be made"),
      id: z.string().describe("The ID of the artifact to rewrite"),
    }),
  });
