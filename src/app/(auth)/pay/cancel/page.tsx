import { PayScreen } from "../pay-screen";

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <PayScreen searchParams={searchParams} result="cancel" />;
}
