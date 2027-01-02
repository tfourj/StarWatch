import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useRepoSort, useSaveRepoSort } from "@/hooks/use-session";
import { errorMessage } from "@/lib/api";

export function RepoSortSettings() {
  const { data } = useRepoSort();
  const save = useSaveRepoSort();
  if (!data) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Repositories</CardTitle>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-4">
        <div>
          <Label htmlFor="remember-repo-sort">Remember sorting</Label>
          <p className="mt-1 text-xs text-muted-foreground">
            The Repositories page opens with the sort you last picked, on all your devices.
          </p>
        </div>
        <Switch
          id="remember-repo-sort"
          checked={data.remember}
          onCheckedChange={(remember) =>
            save.mutate({ remember }, { onError: (err) => toast.error(errorMessage(err)) })
          }
        />
      </CardContent>
    </Card>
  );
}
