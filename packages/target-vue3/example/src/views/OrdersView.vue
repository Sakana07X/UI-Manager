<script setup lang="ts">
import {computed, ref, useTemplateRef} from 'vue'
import {useRoute} from 'vue-router'
import OrdersLayout from '../ui-gen/orders-list.layout.vue'
import UiIcon from '../components/UiIcon.vue'
import {orders, money} from '../orders'

const route = useRoute()
const drawer = useTemplateRef<HTMLDialogElement>('drawer')
const client = ref('')
const amount = ref<number | null>(null)
const query = ref('')
const canCreate = computed(() => route.query.role !== 'viewer')
const revenue = computed(() => orders.value.reduce((total,item) => total + item.amount, 0))
const pending = computed(() => orders.value.filter(order => order.status === '待发货').length)
const results = computed(() => orders.value.filter(order =>
  (order.id + ' ' + order.client).toLowerCase().includes(query.value.trim().toLowerCase())))
function openCreateOrder() {
  if (canCreate.value) drawer.value?.showModal()
}
function create() {
  if (!canCreate.value || !client.value.trim() || !amount.value || amount.value <= 0) return
  orders.value.unshift({id:'ORD-' + (1045 + orders.value.length),client:client.value.trim(),
    amount:amount.value,status:'待发货'})
  query.value = ''
  drawer.value?.close()
}
function reset() {
  client.value = ''
  amount.value = null
}
</script>

<template>
  <OrdersLayout>
    <template #toolbar>
      <header>
        <div><p class="eyebrow">OPERATIONS / 01</p><h1>订单管理</h1></div>
        <button v-if="canCreate" class="primary" type="button" @click="openCreateOrder">
          <UiIcon name="lucide:plus"/> 新建订单
        </button>
        <span v-else>只读模式</span>
      </header>
    </template>
    <template #orders-count>
      <article><h2>订单总数</h2><strong>{{ orders.length }}</strong></article>
    </template>
    <template #revenue>
      <article><h2>订单金额</h2><strong>{{ money(revenue) }}</strong></article>
    </template>
    <template #pending>
      <article><h2>待发货</h2><strong>{{ pending }}</strong></article>
    </template>
    <template #order-table>
      <section class="paper" aria-label="订单清单">
        <header><h2>全部订单</h2>
          <label class="filter"><UiIcon name="lucide:search"/>
            <input v-model="query" type="search" placeholder="搜索订单号或客户" aria-label="搜索订单号或客户">
          </label>
        </header>
        <table v-if="results.length">
          <thead><tr><th scope="col">订单号</th><th scope="col">客户</th>
            <th scope="col">金额</th><th scope="col">状态</th></tr></thead>
          <tbody>
            <tr v-for="order in results" :key="order.id">
              <th scope="row"><RouterLink data-testid="open-order"
                :to="{name:'order-detail',params:{id:order.id}, query:route.query}">{{ order.id }}</RouterLink></th>
              <td>{{ order.client }}</td><td>{{ money(order.amount) }}</td>
              <td><span class="status">{{ order.status }}</span></td>
            </tr>
          </tbody>
        </table>
        <p v-else role="status">没有匹配的订单。</p>
      </section>
    </template>
    <template #create-order>
      <dialog ref="drawer" aria-labelledby="drawer-title" @close="reset">
        <form @submit.prevent="create">
          <h2 id="drawer-title">新建订单</h2>
          <label>客户<input v-model.trim="client" autofocus required maxlength="80" pattern=".*\S.*"></label>
          <label>金额（元）<input v-model.number="amount" type="number" required min="1" max="99999999"></label>
          <footer>
            <button type="button" @click="drawer?.close()">取消</button>
            <button class="primary" type="submit">保存订单</button>
          </footer>
        </form>
      </dialog>
    </template>
  </OrdersLayout>
</template>
