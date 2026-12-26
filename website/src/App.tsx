import { ArrowUpRight, Plus } from 'lucide-react';
import { Brand } from './Brand';
import { useEntrances } from './Motion';
import { Hero } from './Hero';
import Library from './Library';
import { Workflow } from './Workflow';
import { InstallOptions } from './Actions';
import { guide, repo, release, version } from './product';

const questions = [
  ['Which agents work with Relay?', 'Relay supports Codex and Claude Code on Apple silicon Macs running macOS 13 or later. You can use either agent on its own or manage both together.'],
  ['Will Relay find my existing skills?', 'Yes. Relay reads the skill folders your agents already use. Select a project to include its local skills, too. You can keep installing skills outside Relay.'],
  ['Do I need an account?', 'You can browse your local library without signing in. Codex account plugins require a Codex login. If you enable agent-written descriptions, your chosen agent handles those requests.'],
  ['What leaves my Mac?', 'Browsing your library is local. Discover sends search terms to skills.sh. Source and update checks contact the relevant repositories. Optional agent features use the provider you select.'],
  ['Does Relay update skills automatically?', 'Automatic updates are off by default. You can turn them on for individual installations or the whole library. Relay leaves locally modified skills for you to review.'],
  ['Why might macOS block the DMG?', 'Apple hasn’t notarized the prebuilt app. The DMG and Homebrew Cask both use that build. If you trust the release, verify the download and follow the first-open guide. Stop if macOS reports damage or malware.'],
];

function Faq() {
  return <section className="faq wrap" id="faq" aria-labelledby="faq-title">
    <h2 id="faq-title">Questions</h2>
    <div className="qa">
      {questions.map(([question, answer]) => <details key={question}>
        <summary>{question}<Plus size={20}/></summary>
        <p>{answer} {question.includes('DMG') && <a href={repo+'#run-on-your-mac'} target="_blank" rel="noreferrer">First-open guide</a>}</p>
      </details>)}
    </div>
  </section>;
}

export default function App() {
  useEntrances();
  return <>
    <a className="skip" href="#features">Skip to sample library</a>
    <main>
      <Hero/>
      <Library/>
      <Workflow/>
      <Faq/>
      <section id="install" className="install wrap" aria-labelledby="install-title">
        <div className="words">
          <h2 id="install-title">Get Relay for Mac.</h2>
          <p>Free and open source. For Apple silicon Macs running macOS 13 or later.</p>
          <a className="text-link" href={release} target="_blank" rel="noreferrer">Release {version}<ArrowUpRight size={16}/></a>
        </div>
        <InstallOptions/>
      </section>
    </main>
    <footer className="wrap footer">
      <a href="#home" aria-label="Relay home"><Brand/></a>
      <a href={repo}>GitHub</a>
      <a href={guide}>Docs</a>
      <a href={repo+'/issues'}>Issues</a>
      <a href={repo+'/blob/main/LICENSE'}>MIT License</a>
    </footer>
  </>;
}
