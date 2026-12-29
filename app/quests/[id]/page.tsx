import { QuestView } from "@/components/QuestView";

export default async function QuestPage({ params }: { params: Promise<{ id: string }> }) {
  return <QuestView id={Number((await params).id)} />;
}
