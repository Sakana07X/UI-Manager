<script setup lang="ts">
import {computed} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import DetailLayout from '../ui-gen/order-detail.layout.vue'
import UiIcon from '../components/UiIcon.vue'
import {money, orders} from '../orders'

const props = defineProps<{id:string}>()
const router = useRouter()
const route = useRoute()
const order = computed(() => orders.value.find(item => item.id === props.id))
function back() {
  const list = {name:'orders-list', query:route.query}
  if (router.options.history.state.back === router.resolve(list).fullPath) router.back()
  else router.replace(list)
}
</script>

<template>
  <DetailLayout>
    <template #summary>
      <section class="paper">
        <button type="button" data-testid="back-orders" @click="back">
          <UiIcon name="lucide:arrow-left"/> 返回订单
        </button>
        <p class="eyebrow">ORDER DETAILS / 02</p>
        <h1>{{ order ? order.id : '未找到订单' }}</h1>
        <template v-if="order">
          <p>{{ order.client }}</p>
          <strong>{{ money(order.amount) }}</strong>
        </template>
      </section>
    </template>
    <template #timeline>
      <aside class="paper"><h2>履约状态</h2>
        <p v-if="order"><span class="status">{{ order.status }}</span></p>
        <p v-else>请返回列表确认订单号。</p>
      </aside>
    </template>
  </DetailLayout>
</template>
