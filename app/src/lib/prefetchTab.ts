import type { QueryClient } from "@tanstack/react-query";
import { loadActiveSkus, loadShowDays, loadSites, loadSkuPacks } from "../data";
import { torontoNow } from "./dates";
import { supabase } from "./supabase";
import { PACKS_KEY, SKUS_KEY, SITES_KEY } from "./queryKeys";

export type AppTab = "/" | "/inventory" | "/schedule" | "/training" | "/pay";

const TAB_ORDER: AppTab[] = ["/", "/inventory", "/schedule", "/training", "/pay"];

export function tabForPath(path: string): AppTab {
  if (path.startsWith("/inventory") || path.startsWith("/stock") || path.startsWith("/pickup")) return "/inventory";
  if (path.startsWith("/schedule") || path.startsWith("/history") || path.startsWith("/time")) return "/schedule";
  if (path.startsWith("/training")) return "/training";
  if (path.startsWith("/pay")) return "/pay";
  return "/";
}

export function nextTab(path: string): AppTab {
  const current = tabForPath(path);
  const index = TAB_ORDER.indexOf(current);
  return TAB_ORDER[(index + 1) % TAB_ORDER.length] ?? "/inventory";
}

export function prefetchTab(queryClient: QueryClient, tab: string): void {
  void queryClient.prefetchQuery({ queryKey: SITES_KEY, queryFn: loadSites });
  if (tab === "/inventory" || tab.startsWith("/inventory")) {
    void queryClient.prefetchQuery({ queryKey: SKUS_KEY, queryFn: loadActiveSkus });
    void queryClient.prefetchQuery({ queryKey: PACKS_KEY, queryFn: loadSkuPacks });
  }
  if (tab === "/" || tab === "/schedule" || tab.startsWith("/schedule")) {
    const today = torontoNow().today;
    void queryClient.prefetchQuery({ queryKey: ["shows", today], queryFn: () => loadShowDays(today) });
  }
  if (tab === "/training" || tab.startsWith("/training")) {
    void queryClient.prefetchQuery({
      queryKey: ["models"],
      queryFn: async () => {
        const { data, error } = await supabase.from("models").select("id, code, name").order("code");
        if (error) throw new Error(error.message);
        return data ?? [];
      },
    });
  }
}
