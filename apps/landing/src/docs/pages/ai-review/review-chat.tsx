import type { DocMeta } from '../../types';

const MAX_PINS = 10;
import { Btn, Card, Chip, DocLink, H2, Illustration, Note, Steps, Thread, Ui } from '../../kit';

export const meta: DocMeta = {
  title: 'Ask about a review',
  summary: 'Ask follow-up questions about a review and the code it covers.',
};

function ChatPicture(): JSX.Element {
  return (
    <Illustration
      label="Chat about this review on pull request 612, opened under the list, with one pinned finding: the blocker on paid_at. The answer card for it has three parts: What it means, Why it matters, What would fix it."
      caption="Chat about this review: a pinned finding, and the card that explains it."
      title="Chat about this review"
      meta="1 pinned · 2 messages"
    >
      <p>
        <Chip tone="red">Blocker · RefundPolicy.allows() never reads paid_at ×</Chip>
      </p>
      <Card title="What it means">allows() only looks at the order's status, so an old paid order still passes.</Card>
      <Card title="Why it matters">Refunds after the 30-day window go through, which PAY-142 forbids.</Card>
      <Card title="What would fix it">Compare order.paid_at with the refund window before returning True.</Card>
      <Thread comments={[{ who: 'You', text: 'Is the window 30 calendar days or 30 working days?' }]} />
      <p>
        <Btn tone="go">Ask</Btn>
      </p>
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        A finding is short by design. When you want to know more (why it matters, whether it really applies, what a fix
        would look like), ask in <Ui>Chat about this review</Ui>. The chat knows the whole review and the code it read,
        so you do not have to explain the context.
      </p>

      <H2 id="ask-a-question">Ask a question</H2>
      <Steps>
        <li>
          Open the pull request's <Ui>AI Review</Ui> tab. <Ui>Chat about this review</Ui> is a section under the list,
          at the full width of the tab. It starts closed: press its title to open it, and again to close it. When it
          is closed, the title shows what it holds, for example <Ui>2 pinned · 4 messages</Ui>.
        </li>
        <li>
          Type your question in the box (<Ui>Ask about this review</Ui>).
        </li>
        <li>
          Press <Ui>Ask</Ui>. The question shows at once and the answer follows. The button reads <Ui>Answering…</Ui>{' '}
          meanwhile.
        </li>
      </Steps>
      <p>
        There is one chat per review, and it covers every finding. A new review of the same pull request starts with an
        empty chat. One answer runs at a time. Ensemble reads the chat only when you open it.
      </p>

      <H2 id="explain-findings">Explain findings</H2>
      <ChatPicture />
      <Steps>
        <li>
          Pick a finding in the list. Under its title, press <Ui>Add to chat</Ui>. The finding goes into the chat as a
          pill, the chat opens, and the button reads <Ui>In chat</Ui>. Add more findings the same way, up to{' '}
          {MAX_PINS}. Press a pill&rsquo;s × to take it out.
        </li>
        <li>
          Add a question if you want, or just press <Ui>Ask</Ui> to explain them.
        </li>
        <li>
          Read the card for each: <Ui>What it means</Ui>, <Ui>Why it matters</Ui>, where it is, and{' '}
          <Ui>What would fix it</Ui>.
        </li>
      </Steps>
      <p>
        Only the AI findings of the review the chat belongs to have <Ui>Add to chat</Ui>. Reviewer threads, SonarCloud
        issues and CI checks do not; to ask about one, say in your question which one you mean.
      </p>

      <H2 id="what-it-can-read">What it can read</H2>
      <ul>
        <li>The pull request's title and description, the review's verdict, summary and every finding, with your rewording.</li>
        <li>The ticket's story and its check, and the follow-up of earlier findings.</li>
        <li>
          After a deep review: the repository at the commit that was reviewed, so it can open other files. After a quick
          review: the diff only.
        </li>
      </ul>
      <p>
        The chat can read; it cannot change files, run commands or reach the web. If the pull request has new commits
        since the review, the chat says <Ui>Answers are about the reviewed commit; the PR has moved on.</Ui> Run a new
        review to talk about the new code.
      </p>

      <H2 id="earlier-chats">Earlier chats</H2>
      <p>
        <Ui>Earlier reviews' chats</Ui>, under the chat, lists the chats of earlier reviews of the pull request. Pick
        one to read it. Earlier chats are read-only.
      </p>
      <Note>
        Each answer uses your own AI subscription or API key, with a small cap per answer on an API key. The chat stays
        on your computer and is never posted or shared with teammates. See{' '}
        <DocLink to="settings/ai-usage-and-spend">AI usage and spend</DocLink>.
      </Note>
    </>
  );
}
