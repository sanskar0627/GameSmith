"use client";

import { useState, type FormEvent } from "react";
import { ChevronDown, Download, Save } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { downloadUrl, FilesApiError, playableDownloadUrl, saveVersion } from "@/lib/games/files-api";
import { useEditorSession } from "./editor-session";

/** Editor header actions: save the files as a version, and downloads. */
export function EditorActions({ gameId }: { gameId: string }) {
  const { agentBusy, flush } = useEditorSession();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (!(await flush())) {
        toast.add({ type: "error", title: "Some files aren’t saved", description: "Save them first, then try again." });
        return;
      }
      const version = await saveVersion(gameId, label);
      setOpen(false);
      setLabel("");
      toast.add({ title: `Saved v${version.version}`, description: "It’s in the version history. You can restore it any time." });
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn’t save a version",
        description: error instanceof FilesApiError ? error.message : "Something went wrong. Try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="sm" className="text-muted-foreground" />}
        >
          <Download data-icon="inline-start" /> <span className="max-sm:sr-only">Download</span>{" "}
          <ChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem render={<a href={downloadUrl(gameId)} download />}>
            <span className="flex flex-col">
              <span>Source code</span>
              <span className="text-[12px] text-muted-foreground">Edit it anywhere with Vite</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={playableDownloadUrl(gameId)} download />}>
            <span className="flex flex-col">
              <span>Playable build</span>
              <span className="text-[12px] text-muted-foreground">Upload to any static host</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        disabled={agentBusy}
        title={agentBusy ? "Wait for Smith to finish first" : undefined}
        onClick={() => setOpen(true)}
      >
        <Save data-icon="inline-start" /> <span className="max-sm:sr-only">Save version</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>Save a version</DialogTitle>
              <DialogDescription>Keeps these files in the version history, so you can come back to them.</DialogDescription>
            </DialogHeader>
            <Input
              autoFocus
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={60}
              placeholder="What changed? (optional)"
              aria-label="Version name"
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="ember" disabled={saving}>
                {saving && <PixelLoader size="sm" label="Saving" />} Save version
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
