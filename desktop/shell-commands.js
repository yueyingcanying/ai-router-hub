// Display vocabulary only. These names never enable or authorize execution.
// Keep keys lowercase. A multiword key adds another level of subcommands.
const families = {
  git: 'add am apply archive bisect blame branch bundle checkout cherry cherry-pick clean clone commit config describe diff difftool fetch format-patch fsck gc grep help init log ls-files ls-remote merge mv notes pull push range-diff rebase reflog remote reset restore revert rev-parse rm show shortlog sparse-checkout stash status submodule switch tag worktree',
  'git remote': 'add get-url prune remove rename set-url show update',
  'git stash': 'apply branch clear drop list pop push show',
  'git worktree': 'add list lock move prune remove repair unlock',
  'git submodule': 'add init status sync update',
  gh: 'api auth browse issue pr release repo run workflow',
  'gh pr': 'checkout checks close comment create diff list merge review status view',
  npm: 'access audit cache ci config create dedupe diff docs exec explain help init install i link list ls outdated pack ping pkg publish rebuild root run run-script search start stop test t uninstall update version view',
  pnpm: 'add audit build config create dev dlx exec fetch import init install link list outdated prune publish remove run start store test update why',
  yarn: 'add build cache config create dev dlx init install link list npm remove run start test upgrade why',
  bun: 'add build create dev init install pm remove run test update x',
  deno: 'add bench check compile eval fmt info install lint run task test',
  pip: 'cache check config download freeze help index install list show uninstall wheel',
  uv: 'add build cache export init lock pip publish python remove run sync tool tree venv',
  poetry: 'add build check env init install lock new publish remove run show update',
  conda: 'activate create deactivate env info install list remove run update',
  cargo: 'add bench build check clean clippy doc fetch fmt init install new publish remove run test tree update',
  rustup: 'component default show target toolchain update',
  go: 'build clean doc env fmt generate get install list mod run test tool version vet work',
  'go mod': 'download edit graph init tidy vendor verify why',
  dotnet: 'add build clean format list new pack publish restore run test tool watch',
  docker: 'build buildx compose container cp create exec image images info inspect kill login logs network ps pull push restart rm rmi run start stats stop tag version volume',
  'docker compose': 'build config create down exec images logs ls ps pull push restart run start stop up watch',
  kubectl: 'api-resources apply config create delete describe edit exec explain get logs patch port-forward rollout run scale top version wait',
  helm: 'create history install lint list package pull repo rollback show template uninstall upgrade',
  terraform: 'apply destroy fmt init output plan show state validate workspace',
  systemctl: 'daemon-reload disable enable is-active list-units reload restart start status stop',
  winget: 'configure export import install list search show source uninstall upgrade',
  scoop: 'bucket cleanup info install list search status uninstall update',
  brew: 'cleanup doctor info install list search services uninstall update upgrade',
  apt: 'autoremove clean install list remove search show update upgrade'
};

const commands = [
  // Shell builtins, files, data processing and diagnostics
  'alias bg break cd command continue declare echo env eval exec exit export false fg getopts hash history jobs kill local popd printf pushd pwd read readonly return set shift source test time trap true type umask unalias unset wait which whoami xargs',
  'awk basename cat chmod chown cmp cp cut date df diff dirname du file find fmt grep egrep head join less ln ls mkdir mktemp more mv od paste patch realpath readlink rm rmdir sed seq sort split stat strings tail tee touch tr tree uniq wc whereis yes',
  'bash sh zsh fish dash sudo su nohup timeout watch sleep uname id hostname free ps top htop uptime lsof pgrep pkill journalctl man pwd printenv clear nano vim vi tmux screen',
  'tar gzip gunzip zip unzip 7z xz bzip2 sha256sum md5sum openssl jq yq rg fd bat fzf ag rsync curl wget ssh scp sftp ping dig nslookup ip netstat ifconfig ss traceroute',
  // Windows cmd and PowerShell
  'cmd powershell pwsh wsl wt dir chdir cls copy del erase move ren rename md rd mklink call start pause ver where path setlocal endlocal setx findstr fc attrib xcopy robocopy tasklist taskkill systeminfo ipconfig tracert net netsh sc reg schtasks certutil chcp doskey explorer notepad clip sort more',
  'get-childitem get-content set-content add-content clear-content get-item set-item copy-item move-item remove-item new-item rename-item test-path resolve-path join-path split-path get-location set-location push-location pop-location get-itemproperty get-filehash get-acl get-command get-help get-alias get-history get-date get-variable get-module import-module install-module get-process start-process stop-process get-service start-service restart-service stop-service get-ciminstance get-computerinfo',
  'select-object where-object foreach-object sort-object group-object measure-object compare-object select-string out-file out-string out-null format-list format-table write-host write-output write-error write-warning write-verbose read-host start-sleep invoke-command invoke-expression invoke-webrequest invoke-restmethod convertto-json convertfrom-json convertto-csv convertfrom-csv import-csv export-csv expand-archive compress-archive get-clipboard set-clipboard',
  'gci gc sl ni ri gi mi ci gcm gps gwmi iwr irm iex select foreach measure ft fl sls',
  // Language runtimes, test runners, builds and package tools
  'node nodejs npx corepack tsc tsx vite eslint prettier jest vitest webpack rollup next ng vue playwright cypress yarnpkg bunx',
  'python python2 python3 py pip3 pipx uvx virtualenv pytest black ruff mypy pylint jupyter ipython flask django-admin streamlit',
  'java javac jar mvn mvnw gradle gradlew kotlinc scala ruby gem bundle rails php composer swift swiftc rustc dart flutter gcc g++ clang clang++ cc c++ make cmake ninja meson msbuild nuget',
  'code code-insiders adb ghc sqlite3 mysql psql mongosh redis-cli podman docker-compose aws az gcloud firebase vercel choco dnf yum pacman apk'
];

export const subcommands = new Map(Object.entries(families).map(([key, words]) => [key, new Set(words.split(' '))]));
for (const [alias, name] of [['pip3', 'pip'], ['uv pip', 'pip'], ['docker-compose', 'docker compose']]) {
  subcommands.set(alias, subcommands.get(name));
}
export const commandNames = new Set([...commands.join(' ').split(' '), ...Object.keys(families).filter(name => !name.includes(' '))]);
