import {ref} from 'vue'

export type Order = {id:string; client:string; amount:number; status:'待发货'|'已完成'|'已发货'}
export const orders = ref<Order[]>([
  {id:'ORD-1048',client:'春禾商店',amount:1280,status:'待发货'},
  {id:'ORD-1047',client:'青山书屋',amount:2480,status:'已发货'},
  {id:'ORD-1046',client:'白塔咖啡',amount:660,status:'待发货'},
  {id:'ORD-1045',client:'白日工作室',amount:3800,status:'已完成'},
])
export const money = (value:number) => new Intl.NumberFormat('zh-CN', {
  style:'currency', currency:'CNY', maximumFractionDigits:0,
}).format(value)
