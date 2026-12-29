<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { CircleCheck, RefreshCw } from "@lucide/vue";
import FilterSelect from "@/components/FilterSelect.vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import {
  appError,
  connectionKey,
  dialectOf,
  executeSql,
  listProfiles,
  listResources,
  secretForCluster,
  sortSecretsForCluster,
  toCommandError,
  toConfig,
  type ClusterSummary,
  type CommandError,
  type ConnectionFields,
  type Fetched,
  type ProfileSummary,
  type SecretSummary,
} from "@/lib/api";

/** 接続先の設定。データベースはツリーで選ぶので、ここでは扱わない。 */
const conn = defineModel<ConnectionFields>({ required: true });

/** AWS の設定ファイルから読んだプロファイル。null なら未取得か、読み込みに失敗した。 */
const profiles = ref<ProfileSummary[] | null>(null);
const profileError = ref<CommandError | null>(null);
const loadingProfiles = ref(false);

async function loadProfiles() {
  loadingProfiles.value = true;
  try {
    profiles.value = await listProfiles();
    profileError.value = null;
  } catch (e) {
    profiles.value = null;
    profileError.value = toCommandError(e);
  } finally {
    loadingProfiles.value = false;
  }
}

onMounted(loadProfiles);

/**
 * 一覧にないプロファイル名を手入力したときに、セレクトボックスで選ぶ値。
 * 名前には使われない文字にして、実在のものと区別する。
 */
const NOT_IN_LIST = "\u0000";

const profileSelectValue = computed(() => {
  const name = conn.value.profile;
  if (name === "") return "";
  return profiles.value?.some((p) => p.name === name) ? name : NOT_IN_LIST;
});

function onSelectProfile(event: Event) {
  const name = (event.target as HTMLSelectElement).value;
  if (name === NOT_IN_LIST) return;
  conn.value.profile = name;
  // プロファイルにリージョンが設定されていれば、それに合わせる
  const region = profiles.value?.find((p) => p.name === name)?.region;
  if (region) conn.value.region = region;
}

/** 接続テストに成功した接続先（`connectionKey`）。設定を変えたら、テストし直すまで成功の表示を消す。 */
const testedKey = ref<string | null>(null);
const currentKey = computed(() => connectionKey(conn.value));
const connected = computed(() => testedKey.value === currentKey.value);
const testing = ref(false);
const testError = ref<CommandError | null>(null);
/** 接続先が変わるたびに増やす。変わる前に始めた接続テストの結果は捨てる。 */
let connectionGeneration = 0;

watch(currentKey, () => {
  connectionGeneration++;
  testedKey.value = null;
  testing.value = false;
  testError.value = null;
});

async function testConnection() {
  if (testing.value) return;
  const generation = connectionGeneration;
  const key = currentKey.value;
  testing.value = true;
  testError.value = null;
  try {
    await executeSql(toConfig(conn.value, ""), "SELECT 1", null);
    if (generation !== connectionGeneration) return;
    testedKey.value = key;
  } catch (e) {
    if (generation !== connectionGeneration) return;
    testedKey.value = null;
    testError.value = toCommandError(e);
  } finally {
    // 接続先が変わっていれば、watch で既に戻している
    if (generation === connectionGeneration) testing.value = false;
  }
}

/** AWS から取得した一覧。null なら未取得。 */
const clusters = ref<ClusterSummary[] | null>(null);
const secrets = ref<SecretSummary[] | null>(null);
/** 件数の上限で打ち切ったか（一覧ごと）。 */
const truncated = ref({ clusters: false, secrets: false });
const loading = ref(false);
/** 取得のエラー。`target` は取得できなかったもの（`lists` は両方）。 */
const listErrors = ref<{ target: "lists" | "clusters" | "secrets"; error: CommandError }[]>([]);
/** 取得の呼び出しごとに増やす。最新の呼び出しの結果だけを反映する。 */
let fetchSeq = 0;

function clearLists() {
  fetchSeq++;
  clusters.value = null;
  secrets.value = null;
  truncated.value = { clusters: false, secrets: false };
  listErrors.value = [];
  loading.value = false;
}

// プロファイルやリージョンを変えたら、前の一覧は別の環境のものなので消す。
// 取得中なら、その結果も捨てて、新しい環境ですぐ取得し直せるようにする
watch(() => [conn.value.profile, conn.value.region], clearLists);

async function fetchLists() {
  const { profile, region } = conn.value;
  if (!region) {
    listErrors.value = [{ target: "lists", error: appError(msg.value.connectionForm.enterRegion) }];
    return;
  }
  const seq = ++fetchSeq;
  loading.value = true;
  listErrors.value = [];
  let clusterResult: Fetched<ClusterSummary>;
  let secretResult: Fetched<SecretSummary>;
  try {
    ({ clusters: clusterResult, secrets: secretResult } = await listResources(profile, region));
  } catch (e) {
    const error = toCommandError(e);
    clusterResult = { status: "error", value: error };
    secretResult = { status: "error", value: error };
  }
  if (seq !== fetchSeq) return;
  clusters.value = clusterResult.status === "ok" ? clusterResult.value.items : null;
  secrets.value = secretResult.status === "ok" ? secretResult.value.items : null;
  truncated.value = {
    clusters: clusterResult.status === "ok" && clusterResult.value.truncated,
    secrets: secretResult.status === "ok" && secretResult.value.truncated,
  };
  const errors: typeof listErrors.value = [];
  if (clusterResult.status === "error") errors.push({ target: "clusters", error: clusterResult.value });
  if (secretResult.status === "error") errors.push({ target: "secrets", error: secretResult.value });
  // 同じ原因（SSO 切れなど）なら 1 つにまとめる
  if (
    errors.length === 2 &&
    (errors[0].error === errors[1].error ||
      (errors[0].error.kind === errors[1].error.kind && errors[0].error.kind !== "other"))
  ) {
    errors.splice(1, 1);
    errors[0].target = "lists";
  }
  listErrors.value = errors;
  loading.value = false;
}

const selectedCluster = computed(() => clusters.value?.find((c) => c.arn === conn.value.resourceArn));

function onSelectCluster(arn: string) {
  const next = clusters.value?.find((c) => c.arn === arn);
  if (!next) return;
  conn.value.resourceArn = next.arn;
  conn.value.secretArn = secretForCluster(conn.value.secretArn, clusters.value ?? [], next);
  const dialect = dialectOf(next.engine);
  if (dialect) conn.value.engine = dialect;
}

const sortedSecrets = computed(() => sortSecretsForCluster(secrets.value ?? [], selectedCluster.value));

function clusterLabel(c: ClusterSummary): string {
  // 幅が足りないと後ろが切れるため、注意すべきことを先に書く
  const notes = [];
  if (!c.dataApiEnabled) notes.push(msg.value.connectionForm.dataApiOff);
  if (c.status && c.status !== "available") notes.push(c.status);
  notes.push(c.engine + (c.engineVersion ? ` ${c.engineVersion}` : ""));
  return msg.value.connectionForm.clusterLabel(c.identifier, notes);
}

/** 説明が長いと名前が見えにくくなるので、選択肢では切り詰める。全文は選択肢の title で見せる。 */
const DESCRIPTION_MAX = 40;

function secretLabel(s: SecretSummary, full = false): string {
  if (s.arn === selectedCluster.value?.masterUserSecretArn) return msg.value.connectionForm.managedSecret(s.name);
  if (!s.description) return s.name;
  // 絵文字などが途中で切れないよう、文字単位で数える
  const chars = Array.from(s.description);
  const d = !full && chars.length > DESCRIPTION_MAX ? `${chars.slice(0, DESCRIPTION_MAX).join("")}…` : s.description;
  return msg.value.connectionForm.secretLabel(s.name, d);
}

const clusterOptions = computed(() => (clusters.value ?? []).map((c) => ({ value: c.arn, label: clusterLabel(c) })));
const secretOptions = computed(() =>
  sortedSecrets.value.map((s) => ({ value: s.arn, label: secretLabel(s), title: secretLabel(s, true) })),
);
</script>

<template>
  <fieldset class="connection">
    <legend>{{ msg.connectionForm.legend }}</legend>
    <div class="field">
      <label for="conn-profile">{{ msg.connectionForm.profile }}</label>
      <span class="pick">
        <select
          v-if="profiles"
          :aria-label="msg.connectionForm.chooseProfile"
          :title="profileSelectValue === NOT_IN_LIST ? msg.connectionForm.profileNotListed : conn.profile"
          :value="profileSelectValue"
          @change="onSelectProfile"
        >
          <option value="">{{ msg.connectionForm.defaultCredentials }}</option>
          <option v-for="p in profiles" :key="p.name" :value="p.name">{{ p.name }}</option>
          <option :value="NOT_IN_LIST" disabled>{{ msg.connectionForm.notListed }}</option>
        </select>
        <input id="conn-profile" v-model.trim="conn.profile" :placeholder="msg.connectionForm.profilePlaceholder" />
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          :disabled="loadingProfiles"
          :title="msg.connectionForm.reloadProfilesTitle"
          :aria-label="msg.connectionForm.reloadProfiles"
          @click="loadProfiles"
        >
          <RefreshCw :class="{ 'animate-spin': loadingProfiles }" />
        </Button>
      </span>
      <div v-if="profileError" class="list-error" role="alert">
        <p>{{ profileError.hint ?? msg.connectionForm.profilesFailed }}</p>
        <p class="message">{{ profileError.message }}</p>
      </div>
    </div>
    <label>
      {{ msg.connectionForm.region }}
      <input v-model.trim="conn.region" placeholder="ap-northeast-1" />
    </label>
    <div class="fetch">
      <Button type="button" variant="outline" size="sm" :disabled="loading" @click="fetchLists">
        <RefreshCw :class="{ 'animate-spin': loading }" />
        {{ loading ? msg.connectionForm.fetching : msg.connectionForm.fetch }}
      </Button>
    </div>
    <div v-for="item in listErrors" :key="item.target" class="list-error wide" role="alert">
      <p>{{ msg.connectionForm.fetchFailed[item.target] }}{{ item.error.hint ? msg.common.sentenceGap + item.error.hint : "" }}</p>
      <p class="message">{{ item.error.message }}</p>
    </div>
    <p v-if="truncated.clusters || truncated.secrets" class="warn wide">
      {{ msg.connectionForm.truncated(truncated.clusters, truncated.secrets) }}
    </p>
    <div class="field wide">
      <label for="conn-resource-arn">{{ msg.connectionForm.clusterArn }}</label>
      <span class="pick">
        <FilterSelect
          v-if="clusters"
          :model-value="conn.resourceArn"
          :options="clusterOptions"
          :label="msg.connectionForm.chooseCluster"
          :placeholder="clusters.length ? msg.connectionForm.chooseFromList : msg.connectionForm.noClusters"
          @update:model-value="onSelectCluster"
        />
        <input id="conn-resource-arn" v-model.trim="conn.resourceArn" placeholder="arn:aws:rds:...:cluster:..." />
      </span>
      <span v-if="selectedCluster && !selectedCluster.dataApiEnabled" class="warn">
        {{ msg.connectionForm.dataApiOffHint }}
      </span>
    </div>
    <div class="field wide">
      <label for="conn-secret-arn">{{ msg.connectionForm.secretArn }}</label>
      <span class="pick">
        <FilterSelect
          v-if="secrets"
          v-model="conn.secretArn"
          :options="secretOptions"
          :label="msg.connectionForm.chooseSecret"
          :placeholder="secrets.length ? msg.connectionForm.chooseFromList : msg.connectionForm.noSecrets"
        />
        <input id="conn-secret-arn" v-model.trim="conn.secretArn" placeholder="arn:aws:secretsmanager:..." />
      </span>
    </div>
    <div class="field wide">
      <label for="conn-engine">{{ msg.connectionForm.engine }}</label>
      <span class="row">
        <select id="conn-engine" v-model="conn.engine" class="engine" :class="{ missing: !conn.engine }">
          <option value="" disabled>{{ msg.connectionForm.chooseEngine }}</option>
          <option value="mysql">Aurora MySQL</option>
          <option value="postgresql">Aurora PostgreSQL</option>
        </select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          :disabled="testing"
          :title="msg.connectionForm.testTitle"
          @click="testConnection"
        >
          {{ testing ? msg.connectionForm.testing : msg.connectionForm.test }}
        </Button>
        <!-- 接続テストは DB エンジンを確かめないので、確かめた範囲を文言で示す -->
        <span v-if="connected && !testing" class="ok">
          <CircleCheck class="size-4" />{{ msg.connectionForm.testOk }}
        </span>
      </span>
      <div v-if="testError" class="list-error" role="alert">
        <p>{{ testError.hint ?? msg.connectionForm.testFailed }}</p>
        <p class="message">{{ testError.message }}</p>
      </div>
    </div>
    <label class="check wide">
      <input v-model="conn.production" type="checkbox" />
      {{ msg.connectionForm.production }}
    </label>
  </fieldset>
</template>

<style scoped>
.connection {
  display: grid;
  /*
   * 3 列を基本にし、ウィンドウが狭いときだけ列を減らして横にはみ出さないようにする。
   * 24px は列の間の 2 つ分。小数点以下の丸めで 3 列が入らなくならないよう、さらに 1px 引く
   */
  grid-template-columns: repeat(auto-fit, minmax(max(200px, calc((100% - 25px) / 3)), 1fr));
  gap: 12px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 8px 14px 14px;
  margin: 0;
}
.connection legend {
  font-weight: 600;
  padding: 0 4px;
}
label,
.field {
  display: flex;
  flex-direction: column;
  font-size: 12px;
  font-weight: 500;
  color: var(--muted-foreground);
  gap: 4px;
}
select.missing {
  border-color: var(--destructive);
}
label.check {
  flex-direction: row;
  align-items: center;
  gap: 6px;
  color: var(--foreground);
}
.wide {
  grid-column: 1 / -1;
}
.fetch {
  display: flex;
  align-items: end;
}
.pick {
  display: flex;
  align-items: center;
  gap: 6px;
}
.pick select,
.pick .filter-select {
  flex: 0 0 40%;
  min-width: 0;
}
.pick input {
  flex: 1;
  min-width: 0;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.row .engine {
  width: 220px;
}
.ok {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--success);
}
.warn {
  color: var(--warning);
  font-size: 12px;
  margin: 0;
}
.list-error {
  color: var(--destructive-foreground);
  font-size: 12px;
  font-weight: 400;
}
.list-error p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.list-error .message {
  color: var(--muted-foreground);
}
</style>
