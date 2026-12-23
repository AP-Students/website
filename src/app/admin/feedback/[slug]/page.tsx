import FeedbackDetailsClient from './FeedbackDetailsClient';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export default async function FeedbackDetailsPage({ params }: PageProps) {
  return <FeedbackDetailsClient slug={(await params).slug} />;
}