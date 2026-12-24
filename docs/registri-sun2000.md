# Registri Modbus SUN2000 / LUNA2000 / smart meter

Fonti: libreria [huawei-solar-lib](https://github.com/wlcrs/huawei-solar-lib) (consultata il 2026-12-24) e documento Huawei "Solar Inverter Modbus Interface Definitions", Issue 05.
Elenco da documentazione, non verificato sull'inverter: alcuni registri valgono solo per altri modelli.

kw = letto da kilowatto. PDF = indirizzo presente nel documento Huawei Issue 05 (2023-02-16).
R = lettura, RW = lettura e scrittura, W = solo comando.

## Identificazione e versioni (30000–31999)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 30000 | model_name | String |  |  | R |  | x |
| 30015 | serial_number | String |  |  | R |  | x |
| 30025 | pn | String |  |  | R |  | x |
| 30035 | firmware_version | String |  |  | R |  |  |
| 30050 | software_version | String |  |  | R |  |  |
| 30068 | protocol_version_modbus | U32 | 1 |  | R |  |  |
| 30070 | model_id | U16 | 1 |  | R |  | x |
| 30071 | nb_pv_strings | U16 | 1 |  | R |  | x |
| 30072 | nb_mpp_tracks | U16 | 1 |  | R |  | x |
| 30073 | rated_power | U32 | 1 | W | R |  | x |
| 30075 | p_max | U32 | 1 | W | R |  | x |
| 30077 | s_max | U32 | 1 | VA | R |  | x |
| 30079 | q_max_out | I32 | 1 | var | R |  | x |
| 30081 | q_max_in | I32 | 1 | var | R |  | x |
| 30083 | p_max_real | U32 | 1 | W | R |  |  |
| 30085 | s_max_real | U32 | 1 | VA | R |  |  |
| 30105 | product_sales_area | String |  |  | R |  |  |
| 30107 | product_software_number | U16 | 1 |  | R |  |  |
| 30108 | product_software_version_number | U16 | 1 |  | R |  |  |
| 30109 | grid_standard_code_protocol_version | U16 | 1 |  | R |  |  |
| 30110 | unique_id_of_the_software | U16 | 1 |  | R |  |  |
| 30111 | number_of_packages_to_be_upgraded | U16 | 1 |  | R |  |  |
| 30206 | hardware_functional_unit_conf_id | U16 | 1 |  | R |  |  |
| 30207 | subdevice_support_flag | U32 | 1 | enum/bit SubdeviceSupportFlag | R |  |  |
| 30209 | subdevice_in_position_flag | U32 | 1 | enum/bit SubdeviceInPositionFlag | R |  |  |
| 30211 | feature_mask_1 | U32 | 1 | enum/bit FeatureMask1 | R |  |  |
| 30213 | feature_mask_2 | U32 | 1 | enum/bit FeatureMask2 | R |  |  |
| 30215 | feature_mask_3 | U32 | 1 | enum/bit FeatureMask3 | R |  |  |
| 30217 | feature_mask_4 | U32 | 1 | enum/bit FeatureMask4 | R |  |  |
| 30283 | feature_mask_30283 | U32 | 1 | enum/bit FeatureMask30283 | R |  |  |
| 30306 | feature_mask_30306 | U16 | 1 | enum/bit FeatureMask30306 | R |  |  |
| 30308 | feature_mask_30308 | U16 | 1 | enum/bit FeatureMask30308 | R |  |  |
| 30315 | feature_mask_30315 | U16 | 1 | enum/bit FeatureMask30315 | R |  |  |
| 30316 | feature_mask_30316 | U16 | 1 | enum/bit FeatureMask30316 | R |  |  |
| 30320 | feature_mask_30320 | U16 | 1 | enum/bit FeatureMask30320 | R |  |  |
| 30342 | feature_mask_30342 | U16 | 1 | enum/bit FeatureMask30342 | R |  |  |
| 30350 | feature_mask_30350 | U16 | 1 | enum/bit FeatureMask30350 | R |  |  |
| 30366 | realtime_max_active_capability | I32 | 1 |  | R |  |  |
| 30368 | realtime_max_inductive_reactive_capacity | I32 | 1 |  | R |  |  |
| 30561 | offering_name_of_southbound_device_1 | String |  |  | R |  | x |
| 30576 | offering_name_of_southbound_device_2 | String |  |  | R |  | x |
| 30591 | offering_name_of_southbound_device_3 | String |  |  | R |  | x |
| 31000 | hardware_version | String |  |  | R |  | x |
| 31015 | monitoring_board_sn | String |  |  | R |  | x |
| 31025 | monitoring_software_version | String |  |  | R |  | x |
| 31040 | master_dsp_version | String |  |  | R |  | x |
| 31055 | slave_dsp_version | String |  |  | R |  |  |
| 31070 | cpld_version | String |  |  | R |  | x |
| 31085 | afci_version | String |  |  | R |  | x |
| 31100 | builtin_pid_version | String |  |  | R |  |  |
| 31115 | dc_mbus_version | String |  |  | R |  | x |
| 31130 | el_module_version | String |  |  | R |  |  |
| 31145 | afci_2_version | String |  |  | R |  |  |
| 31200 | regkey | String |  |  | R |  | x |

## Stato, allarmi, misure FV e AC (32000–34999)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 32000 | state_1 | U16 | 1 | enum/bit STATE_CODES_1 | R |  | x |
| 32002 | state_2 | U16 | 1 | enum/bit STATE_CODES_2 | R |  | x |
| 32003 | state_3 | U32 | 1 | enum/bit STATE_CODES_3 | R |  | x |
| 32008 | alarm_1 | U16 | 1 | enum/bit ALARM_CODES_1 | R | x | x |
| 32009 | alarm_2 | U16 | 1 | enum/bit ALARM_CODES_2 | R | x | x |
| 32010 | alarm_3 | U16 | 1 | enum/bit ALARM_CODES_3 | R | x | x |
| 32016 | pv_01_voltage | I16 | 10 | V | R | x | x |
| 32017 | pv_01_current | I16 | 100 | A | R | x | x |
| 32018 | pv_02_voltage | I16 | 10 | V | R | x | x |
| 32019 | pv_02_current | I16 | 100 | A | R | x | x |
| 32020 | pv_03_voltage | I16 | 10 | V | R |  | x |
| 32021 | pv_03_current | I16 | 100 | A | R |  | x |
| 32022 | pv_04_voltage | I16 | 10 | V | R |  | x |
| 32023 | pv_04_current | I16 | 100 | A | R |  | x |
| 32024 | pv_05_voltage | I16 | 10 | V | R |  |  |
| 32025 | pv_05_current | I16 | 100 | A | R |  |  |
| 32026 | pv_06_voltage | I16 | 10 | V | R |  |  |
| 32027 | pv_06_current | I16 | 100 | A | R |  |  |
| 32028 | pv_07_voltage | I16 | 10 | V | R |  |  |
| 32029 | pv_07_current | I16 | 100 | A | R |  |  |
| 32030 | pv_08_voltage | I16 | 10 | V | R |  |  |
| 32031 | pv_08_current | I16 | 100 | A | R |  |  |
| 32032 | pv_09_voltage | I16 | 10 | V | R |  |  |
| 32033 | pv_09_current | I16 | 100 | A | R |  |  |
| 32034 | pv_10_voltage | I16 | 10 | V | R |  |  |
| 32035 | pv_10_current | I16 | 100 | A | R |  |  |
| 32036 | pv_11_voltage | I16 | 10 | V | R |  |  |
| 32037 | pv_11_current | I16 | 100 | A | R |  |  |
| 32038 | pv_12_voltage | I16 | 10 | V | R |  |  |
| 32039 | pv_12_current | I16 | 100 | A | R |  |  |
| 32040 | pv_13_voltage | I16 | 10 | V | R |  |  |
| 32041 | pv_13_current | I16 | 100 | A | R |  |  |
| 32042 | pv_14_voltage | I16 | 10 | V | R |  |  |
| 32043 | pv_14_current | I16 | 100 | A | R |  |  |
| 32044 | pv_15_voltage | I16 | 10 | V | R |  |  |
| 32045 | pv_15_current | I16 | 100 | A | R |  |  |
| 32046 | pv_16_voltage | I16 | 10 | V | R |  |  |
| 32047 | pv_16_current | I16 | 100 | A | R |  |  |
| 32048 | pv_17_voltage | I16 | 10 | V | R |  |  |
| 32049 | pv_17_current | I16 | 100 | A | R |  |  |
| 32050 | pv_18_voltage | I16 | 10 | V | R |  |  |
| 32051 | pv_18_current | I16 | 100 | A | R |  |  |
| 32052 | pv_19_voltage | I16 | 10 | V | R |  |  |
| 32053 | pv_19_current | I16 | 100 | A | R |  |  |
| 32054 | pv_20_voltage | I16 | 10 | V | R |  |  |
| 32055 | pv_20_current | I16 | 100 | A | R |  |  |
| 32056 | pv_21_voltage | I16 | 10 | V | R |  |  |
| 32057 | pv_21_current | I16 | 100 | A | R |  |  |
| 32058 | pv_22_voltage | I16 | 10 | V | R |  |  |
| 32059 | pv_22_current | I16 | 100 | A | R |  |  |
| 32060 | pv_23_voltage | I16 | 10 | V | R |  |  |
| 32061 | pv_23_current | I16 | 100 | A | R |  |  |
| 32062 | pv_24_voltage | I16 | 10 | V | R |  |  |
| 32063 | pv_24_current | I16 | 100 | A | R |  |  |
| 32064 | input_power | I32 | 1 | W | R | x | x |
| 32066 | grid_voltage | U16 | 10 | V | R | x | x |
| 32066 | line_voltage_a_b | U16 | 10 | V | R | x | x |
| 32067 | line_voltage_b_c | U16 | 10 | V | R |  | x |
| 32068 | line_voltage_c_a | U16 | 10 | V | R |  | x |
| 32069 | phase_a_voltage | U16 | 10 | V | R |  | x |
| 32070 | phase_b_voltage | U16 | 10 | V | R |  | x |
| 32071 | phase_c_voltage | U16 | 10 | V | R |  | x |
| 32072 | grid_current | I32 | 1000 | A | R |  | x |
| 32072 | phase_a_current | I32 | 1000 | A | R |  | x |
| 32074 | phase_b_current | I32 | 1000 | A | R |  | x |
| 32076 | phase_c_current | I32 | 1000 | A | R |  | x |
| 32078 | day_active_power_peak | I32 | 1 | W | R |  | x |
| 32080 | active_power | I32 | 1 | W | R | x | x |
| 32082 | reactive_power | I32 | 1 | var | R |  | x |
| 32084 | power_factor | I16 | 1000 |  | R |  | x |
| 32085 | grid_frequency | U16 | 100 | Hz | R |  | x |
| 32086 | efficiency | U16 | 100 | % | R |  | x |
| 32087 | internal_temperature | I16 | 10 | °C | R | x | x |
| 32088 | insulation_resistance | U16 | 1000 | MOhm | R |  | x |
| 32089 | device_status | U16 | 1 | enum/bit DEVICE_STATUS_DEFINITIONS | R | x | x |
| 32090 | fault_code | U16 | 1 |  | R |  | x |
| 32091 | startup_time | Timestamp |  |  | R |  | x |
| 32093 | shutdown_time | Timestamp |  |  | R |  | x |
| 32095 | active_power_fast | I32 | 1 | W | R |  |  |
| 32106 | accumulated_yield_energy | U32 | 100 | kWh | R | x | x |
| 32108 | total_dc_input_power | U32 | 100 | kWh | R |  |  |
| 32110 | current_electricity_generation_statistics_time | Timestamp |  |  | R |  |  |
| 32112 | hourly_yield_energy | U32 | 100 | kWh | R |  |  |
| 32114 | daily_yield_energy | U32 | 100 | kWh | R | x | x |
| 32116 | monthly_yield_energy | U32 | 100 | kWh | R |  |  |
| 32118 | yearly_yield_energy | U32 | 100 | kWh | R |  |  |
| 32172 | latest_active_alarm_sn | U32 | 1 |  | R |  |  |
| 32174 | latest_historical_alarm_sn | U32 | 1 |  | R |  |  |
| 32176 | total_bus_voltage | I16 | 10 | V | R |  |  |
| 32177 | max_pv_voltage | I16 | 10 | V | R |  |  |
| 32178 | min_pv_voltage | I16 | 10 | V | R |  |  |
| 32179 | average_pv_negative_voltage_to_ground | I16 | 10 | V | R |  |  |
| 32180 | min_pv_negative_voltage_to_ground | I16 | 10 | V | R |  |  |
| 32181 | max_pv_negative_voltage_to_ground | I16 | 10 | V | R |  |  |
| 32182 | inverter_to_pe_voltage_tolerance | U16 | 1 | V | R |  |  |
| 32183 | iso_feature_information | U16 | 1 |  | R |  |  |
| 32190 | builtin_pid_running_status | U16 | 1 |  | R |  |  |
| 32191 | pv_negative_voltage_to_ground | I16 | 10 | V | R |  |  |
| 32192 | inner_pid_compensation_direction | U16 | 1 | enum/bit InnerPidCompensationDirection | R |  |  |
| 32212 | cumulative_dc_energy_yield_mppt1 | U32 | 100 | kWh | R |  |  |
| 32214 | cumulative_dc_energy_yield_mppt2 | U32 | 100 | kWh | R |  |  |
| 32216 | cumulative_dc_energy_yield_mppt3 | U32 | 100 | kWh | R |  |  |
| 32218 | cumulative_dc_energy_yield_mppt4 | U32 | 100 | kWh | R |  |  |
| 32220 | cumulative_dc_energy_yield_mppt5 | U32 | 100 | kWh | R |  |  |
| 32222 | cumulative_dc_energy_yield_mppt6 | U32 | 100 | kWh | R |  |  |
| 32224 | cumulative_dc_energy_yield_mppt7 | U32 | 100 | kWh | R |  |  |
| 32226 | cumulative_dc_energy_yield_mppt8 | U32 | 100 | kWh | R |  |  |
| 32228 | cumulative_dc_energy_yield_mppt9 | U32 | 100 | kWh | R |  |  |
| 32230 | cumulative_dc_energy_yield_mppt10 | U32 | 100 | kWh | R |  |  |
| 32377 | inverter_activation_status | U16 | 1 |  | R |  |  |

## Diagnostica interna e regolazione (35000–36999)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 35000 | capbank_running_time | U32 | 10 | hour | R |  |  |
| 35002 | internal_fan_1_running_time | U32 | 10 | hour | R |  |  |
| 35021 | inv_module_a_temp | I16 | 10 | °C | R |  |  |
| 35022 | inv_module_b_temp | I16 | 10 | °C | R |  |  |
| 35023 | inv_module_c_temp | I16 | 10 | °C | R |  |  |
| 35024 | anti_reverse_module_1_temp | I16 | 10 | °C | R |  |  |
| 35025 | output_board_relay_ambient_temp_max | I16 | 10 | °C | R |  |  |
| 35027 | anti_reverse_module_2_temp | I16 | 10 | °C | R |  |  |
| 35028 | dc_terminal_1_2_max_temp | I16 | 10 | °C | R |  |  |
| 35029 | ac_terminal_1_2_3_max_temp | I16 | 10 | °C | R |  |  |
| 35038 | phase_a_dc_component_dci | I16 | 1000 | A | R |  |  |
| 35039 | phase_b_dc_component_dci | I16 | 1000 | A | R |  |  |
| 35040 | phase_c_dc_component_dci | I16 | 1000 | A | R |  |  |
| 35041 | leakage_current_rcd | I16 | 1 | mA | R |  |  |
| 35042 | positive_bus_voltage | I16 | 10 | V | R |  |  |
| 35043 | negative_bus_voltage | I16 | 10 | V | R |  |  |
| 35044 | bus_negative_voltage_to_ground | I16 | 10 | V | R |  |  |
| 35300 | active_power_adjustment_mode | U16 | 1 |  | R |  | x |
| 35301 | active_power_adjustment_value | U32 | 1 |  | R |  |  |
| 35303 | active_power_adjustment_command | U16 | 1 |  | R |  | x |
| 35312 | dongle_scenario_status | U16 | 1 | enum/bit DongleScenarioStatus | R |  |  |

## Batteria: unità 1 (37000–37099)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 37000 | storage_unit_1_running_status | U16 | 1 | enum/bit StorageStatus | R |  | x |
| 37001 | storage_unit_1_charge_discharge_power | I32 | 1 | W | R |  | x |
| 37003 | storage_unit_1_bus_voltage | U16 | 10 | V | R |  | x |
| 37004 | storage_unit_1_state_of_capacity | U16 | 10 | % | R |  | x |
| 37005 | storage_unit_1_state_of_health | U16 | 10 | % | R |  |  |
| 37006 | storage_unit_1_working_mode_b | U16 | 1 | enum/bit StorageWorkingModesB | R |  | x |
| 37007 | storage_unit_1_rated_charge_power | U32 | 1 | W | R |  | x |
| 37009 | storage_unit_1_rated_discharge_power | U32 | 1 | W | R |  | x |
| 37014 | storage_unit_1_fault_id | U16 | 1 |  | R |  | x |
| 37015 | storage_unit_1_current_day_charge_capacity | U32 | 100 | kWh | R |  | x |
| 37017 | storage_unit_1_current_day_discharge_capacity | U32 | 100 | kWh | R |  | x |
| 37021 | storage_unit_1_bus_current | I16 | 10 | A | R |  | x |
| 37022 | storage_unit_1_battery_temperature | I16 | 10 | °C | R |  | x |
| 37025 | storage_unit_1_remaining_charge_dis_charge_time | U16 | 1 | min | R |  | x |
| 37026 | storage_unit_1_dcdc_version | String |  |  | R |  | x |
| 37036 | storage_unit_1_bms_version | String |  |  | R |  | x |
| 37046 | storage_maximum_charge_power | U32 | 1 | W | R |  | x |
| 37048 | storage_maximum_discharge_power | U32 | 1 | W | R |  | x |
| 37052 | storage_unit_1_serial_number | String |  |  | R |  | x |
| 37066 | storage_unit_1_total_charge | U32 | 100 | kWh | R |  | x |
| 37068 | storage_unit_1_total_discharge | U32 | 100 | kWh | R |  | x |

## Smart meter (37100–37199)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 37100 | meter_status | U16 | 1 | enum/bit MeterStatus | R |  | x |
| 37101 | grid_a_voltage | I32 | 10 | V | R | x | x |
| 37103 | grid_b_voltage | I32 | 10 | V | R |  | x |
| 37105 | grid_c_voltage | I32 | 10 | V | R |  | x |
| 37107 | active_grid_a_current | I32 | 100 | A | R |  | x |
| 37109 | active_grid_b_current | I32 | 100 | A | R |  | x |
| 37111 | active_grid_c_current | I32 | 100 | A | R |  | x |
| 37113 | power_meter_active_power | I32 | 1 | W | R | x | x |
| 37115 | power_meter_reactive_power | I32 | 1 | var | R |  | x |
| 37117 | active_grid_power_factor | I16 | 1000 |  | R |  | x |
| 37118 | active_grid_frequency | I16 | 100 | Hz | R |  | x |
| 37119 | grid_exported_energy | I32AbsoluteValue | 100 | kWh | R | x | x |
| 37121 | grid_accumulated_energy | I32 | 100 | kWh | R | x | x |
| 37123 | grid_accumulated_reactive_power | I32 | 100 | kvarh | R |  | x |
| 37125 | meter_type | U16 | 1 | enum/bit MeterType | R |  | x |
| 37126 | active_grid_a_b_voltage | I32 | 10 | V | R |  | x |
| 37128 | active_grid_b_c_voltage | I32 | 10 | V | R |  | x |
| 37130 | active_grid_c_a_voltage | I32 | 10 | V | R |  | x |
| 37132 | active_grid_a_power | I32 | 1 | W | R |  | x |
| 37134 | active_grid_b_power | I32 | 1 | W | R |  | x |
| 37136 | active_grid_c_power | I32 | 1 | W | R |  | x |
| 37138 | meter_type_check | U16 | 1 | enum/bit MeterTypeCheck | R |  | x |

## Ottimizzatori (37200–37699)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 37200 | nb_optimizers | U16 | 1 |  | R |  | x |
| 37201 | nb_online_optimizers | U16 | 1 |  | R |  | x |

## Batteria: unità 2, totali, pacchi (37700–39999)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 37700 | storage_unit_2_serial_number | String |  |  | R |  | x |
| 37738 | storage_unit_2_state_of_capacity | U16 | 10 | % | R |  | x |
| 37741 | storage_unit_2_running_status | U16 | 1 | enum/bit StorageStatus | R |  | x |
| 37743 | storage_unit_2_charge_discharge_power | I32 | 1 | W | R |  | x |
| 37746 | storage_unit_2_current_day_charge_capacity | U32 | 100 | kWh | R |  | x |
| 37748 | storage_unit_2_current_day_discharge_capacity | U32 | 100 | kWh | R |  | x |
| 37750 | storage_unit_2_bus_voltage | U16 | 10 | V | R |  | x |
| 37751 | storage_unit_2_bus_current | I16 | 10 | A | R |  | x |
| 37752 | storage_unit_2_battery_temperature | I16 | 10 | °C | R |  | x |
| 37753 | storage_unit_2_total_charge | U32 | 100 | kWh | R |  | x |
| 37755 | storage_unit_2_total_discharge | U32 | 100 | kWh | R |  | x |
| 37758 | storage_rated_capacity | U32 | 1 | Wh | R | x | x |
| 37760 | storage_state_of_capacity | U16 | 10 | % | R | x | x |
| 37762 | storage_running_status | U16 | 1 | enum/bit StorageStatus | R | x | x |
| 37763 | storage_bus_voltage | U16 | 10 | V | R |  | x |
| 37764 | storage_bus_current | I16 | 10 | A | R |  | x |
| 37765 | storage_charge_discharge_power | I32 | 1 | W | R | x | x |
| 37780 | storage_total_charge | U32 | 100 | kWh | R | x | x |
| 37782 | storage_total_discharge | U32 | 100 | kWh | R | x | x |
| 37784 | storage_current_day_charge_capacity | U32 | 100 | kWh | R | x | x |
| 37786 | storage_current_day_discharge_capacity | U32 | 100 | kWh | R | x | x |
| 37799 | storage_unit_2_software_version | String |  |  | R |  | x |
| 37814 | storage_unit_1_software_version | String |  |  | R |  | x |
| 37920 | storage_unit_1_battery_pack_1_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  | x |
| 37921 | storage_unit_1_battery_pack_2_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  | x |
| 37922 | storage_unit_1_battery_pack_3_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  | x |
| 37923 | storage_unit_2_battery_pack_1_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  | x |
| 37924 | storage_unit_2_battery_pack_2_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  | x |
| 37925 | storage_unit_2_battery_pack_3_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  | x |
| 37926 | storage_unit_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  | x |
| 37927 | storage_unit_soh_calibration_release_lower_limit_of_soc | U16 | 1 |  | R |  | x |
| 37954 | storage_unit_1_register_code | String |  |  | R |  |  |
| 37964 | storage_unit_2_register_code | String |  |  | R |  |  |
| 37994 | storage_unit_1_connect_status | U16 | 1 | enum/bit StorageUnitConnectStatus | R |  |  |
| 37995 | storage_unit_2_connect_status | U16 | 1 | enum/bit StorageUnitConnectStatus | R |  |  |
| 38200 | storage_unit_1_battery_pack_1_serial_number | String |  |  | R |  | x |
| 38210 | storage_unit_1_battery_pack_1_firmware_version | String |  |  | R |  | x |
| 38228 | storage_unit_1_battery_pack_1_working_status | U16 | 1 |  | R |  | x |
| 38229 | storage_unit_1_battery_pack_1_state_of_capacity | U16 | 10 | % | R |  | x |
| 38233 | storage_unit_1_battery_pack_1_charge_discharge_power | I32 | 1 | W | R |  | x |
| 38235 | storage_unit_1_battery_pack_1_voltage | U16 | 10 | V | R |  | x |
| 38236 | storage_unit_1_battery_pack_1_current | I16 | 10 | A | R |  | x |
| 38238 | storage_unit_1_battery_pack_1_total_charge | U32 | 100 | kWh | R |  | x |
| 38240 | storage_unit_1_battery_pack_1_total_discharge | U32 | 100 | kWh | R |  | x |
| 38242 | storage_unit_1_battery_pack_2_serial_number | String |  |  | R |  | x |
| 38252 | storage_unit_1_battery_pack_2_firmware_version | String |  |  | R |  | x |
| 38270 | storage_unit_1_battery_pack_2_working_status | U16 | 1 |  | R |  | x |
| 38271 | storage_unit_1_battery_pack_2_state_of_capacity | U16 | 10 | % | R |  | x |
| 38275 | storage_unit_1_battery_pack_2_charge_discharge_power | I32 | 1 | W | R |  | x |
| 38277 | storage_unit_1_battery_pack_2_voltage | U16 | 10 | V | R |  | x |
| 38278 | storage_unit_1_battery_pack_2_current | I16 | 10 | A | R |  | x |
| 38280 | storage_unit_1_battery_pack_2_total_charge | U32 | 100 | kWh | R |  | x |
| 38282 | storage_unit_1_battery_pack_2_total_discharge | U32 | 100 | kWh | R |  | x |
| 38284 | storage_unit_1_battery_pack_3_serial_number | String |  |  | R |  | x |
| 38294 | storage_unit_1_battery_pack_3_firmware_version | String |  |  | R |  | x |
| 38312 | storage_unit_1_battery_pack_3_working_status | U16 | 1 |  | R |  | x |
| 38313 | storage_unit_1_battery_pack_3_state_of_capacity | U16 | 10 | % | R |  | x |
| 38317 | storage_unit_1_battery_pack_3_charge_discharge_power | I32 | 1 | W | R |  | x |
| 38319 | storage_unit_1_battery_pack_3_voltage | U16 | 10 | V | R |  | x |
| 38320 | storage_unit_1_battery_pack_3_current | I16 | 10 | A | R |  | x |
| 38322 | storage_unit_1_battery_pack_3_total_charge | U32 | 100 | kWh | R |  | x |
| 38324 | storage_unit_1_battery_pack_3_total_discharge | U32 | 100 | kWh | R |  | x |
| 38326 | storage_unit_2_battery_pack_1_serial_number | String |  |  | R |  | x |
| 38336 | storage_unit_2_battery_pack_1_firmware_version | String |  |  | R |  | x |
| 38354 | storage_unit_2_battery_pack_1_working_status | U16 | 1 |  | R |  | x |
| 38355 | storage_unit_2_battery_pack_1_state_of_capacity | U16 | 10 | % | R |  | x |
| 38359 | storage_unit_2_battery_pack_1_charge_discharge_power | I32 | 1 | W | R |  | x |
| 38361 | storage_unit_2_battery_pack_1_voltage | U16 | 10 | V | R |  | x |
| 38362 | storage_unit_2_battery_pack_1_current | I16 | 10 | A | R |  | x |
| 38364 | storage_unit_2_battery_pack_1_total_charge | U32 | 100 | kWh | R |  | x |
| 38366 | storage_unit_2_battery_pack_1_total_discharge | U32 | 100 | kWh | R |  | x |
| 38368 | storage_unit_2_battery_pack_2_serial_number | String |  |  | R |  | x |
| 38378 | storage_unit_2_battery_pack_2_firmware_version | String |  |  | R |  | x |
| 38396 | storage_unit_2_battery_pack_2_working_status | U16 | 1 |  | R |  | x |
| 38397 | storage_unit_2_battery_pack_2_state_of_capacity | U16 | 10 | % | R |  | x |
| 38401 | storage_unit_2_battery_pack_2_charge_discharge_power | I32 | 1 | W | R |  | x |
| 38403 | storage_unit_2_battery_pack_2_voltage | U16 | 10 | V | R |  | x |
| 38404 | storage_unit_2_battery_pack_2_current | I16 | 10 | A | R |  | x |
| 38406 | storage_unit_2_battery_pack_2_total_charge | U32 | 100 | kWh | R |  | x |
| 38408 | storage_unit_2_battery_pack_2_total_discharge | U32 | 100 | kWh | R |  | x |
| 38410 | storage_unit_2_battery_pack_3_serial_number | String |  |  | R |  | x |
| 38420 | storage_unit_2_battery_pack_3_firmware_version | String |  |  | R |  | x |
| 38438 | storage_unit_2_battery_pack_3_working_status | U16 | 1 |  | R |  | x |
| 38439 | storage_unit_2_battery_pack_3_state_of_capacity | U16 | 10 | % | R |  | x |
| 38443 | storage_unit_2_battery_pack_3_charge_discharge_power | I32 | 1 | W | R |  | x |
| 38445 | storage_unit_2_battery_pack_3_voltage | U16 | 10 | V | R |  | x |
| 38446 | storage_unit_2_battery_pack_3_current | I16 | 10 | A | R |  | x |
| 38448 | storage_unit_2_battery_pack_3_total_charge | U32 | 100 | kWh | R |  | x |
| 38450 | storage_unit_2_battery_pack_3_total_discharge | U32 | 100 | kWh | R |  | x |
| 38452 | storage_unit_1_battery_pack_1_maximum_temperature | I16 | 10 | °C | R |  | x |
| 38453 | storage_unit_1_battery_pack_1_minimum_temperature | I16 | 10 | °C | R |  | x |
| 38454 | storage_unit_1_battery_pack_2_maximum_temperature | I16 | 10 | °C | R |  | x |
| 38455 | storage_unit_1_battery_pack_2_minimum_temperature | I16 | 10 | °C | R |  | x |
| 38456 | storage_unit_1_battery_pack_3_maximum_temperature | I16 | 10 | °C | R |  | x |
| 38457 | storage_unit_1_battery_pack_3_minimum_temperature | I16 | 10 | °C | R |  | x |
| 38458 | storage_unit_2_battery_pack_1_maximum_temperature | I16 | 10 | °C | R |  | x |
| 38459 | storage_unit_2_battery_pack_1_minimum_temperature | I16 | 10 | °C | R |  | x |
| 38460 | storage_unit_2_battery_pack_2_maximum_temperature | I16 | 10 | °C | R |  | x |
| 38461 | storage_unit_2_battery_pack_2_minimum_temperature | I16 | 10 | °C | R |  | x |
| 38462 | storage_unit_2_battery_pack_3_maximum_temperature | I16 | 10 | °C | R |  | x |
| 38463 | storage_unit_2_battery_pack_3_minimum_temperature | I16 | 10 | °C | R |  | x |
| 39003 | storage_unit_1_battery_pack_1_model_name | String |  |  | R |  |  |
| 39018 | storage_unit_1_battery_pack_2_model_name | String |  |  | R |  |  |
| 39033 | storage_unit_1_battery_pack_3_model_name | String |  |  | R |  |  |
| 39048 | storage_unit_2_battery_pack_1_model_name | String |  |  | R |  |  |
| 39063 | storage_unit_2_battery_pack_2_model_name | String |  |  | R |  |  |
| 39078 | storage_unit_2_battery_pack_3_model_name | String |  |  | R |  |  |
| 39300 | storage_unit_1_battery_pack_4_serial_number | String |  |  | R |  |  |
| 39310 | storage_unit_1_battery_pack_4_firmware_version | String |  |  | R |  |  |
| 39325 | storage_unit_1_battery_pack_4_working_status | U16 | 1 |  | R |  |  |
| 39326 | storage_unit_1_battery_pack_4_state_of_capacity | U16 | 10 | % | R |  |  |
| 39327 | storage_unit_1_battery_pack_4_soh_calibration_status | U16 | 1 | enum/bit BatterySohCalibrationStatus | R |  |  |
| 39328 | storage_unit_1_battery_pack_4_charge_discharge_power | I32 | 1 | W | R |  |  |
| 39330 | storage_unit_1_battery_pack_4_voltage | U16 | 10 | V | R |  |  |
| 39334 | storage_unit_1_battery_pack_4_total_discharge | U32 | 100 | kWh | R |  |  |
| 39336 | storage_unit_1_battery_pack_4_maximum_temperature | I16 | 10 | °C | R |  |  |
| 39337 | storage_unit_1_battery_pack_4_minimum_temperature | I16 | 10 | °C | R |  |  |
| 39338 | storage_unit_1_battery_pack_4_model_name | String |  |  | R |  |  |
| 39354 | storage_heating_status | U16 | 1 | enum/bit StorageHeatingStatus | R |  |  |

## Comandi e impostazioni inverter (40000–46999)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 40000 | system_time | Timestamp |  |  | R |  | x |
| 40000 | system_time_raw | U32 | 1 | seconds | R |  | x |
| 40037 | q_u_characteristic_curve_model | U16 | 1 |  | RW |  | x |
| 40038 | q_u_scheduling_trigger_power_percentage | I16 | 1 |  | RW |  | x |
| 40122 | power_factor_2 | I16 | 1000 |  | RW |  | x |
| 40123 | reactive_power_compensation | I16 | 1000 |  | RW |  | x |
| 40124 | reactive_power_adjustment_time | U16 | 1 | seconds | RW |  |  |
| 40125 | active_power_percentage_derating | I16 | 10 | % | RW |  | x |
| 40126 | active_power_fixed_value_derating | U32 | 1 | W | RW |  | x |
| 40128 | reactive_power_compensation_at_night | I16 | 1000 |  | RW |  |  |
| 40129 | fixed_reactive_power_at_night | I32 | 1 | var | RW |  | x |
| 40196 | characteristic_curve_reactive_power_adjustment_time | U16 | 1 | seconds | RW |  | x |
| 40197 | percent_apparent_power | U16 | 10 | % | RW |  |  |
| 40198 | q_u_scheduling_exit_power_percentage | I16 | 1 | % | RW |  | x |
| 40200 | startup | U16 | 1 |  | W |  | x |
| 40201 | shutdown | U16 | 1 |  | W |  | x |
| 40239 | historical_generation_clearance | U16 | 1 |  | W |  |  |
| 42000 | grid_code | U16 | 1 | enum/bit GRID_CODES | R |  | x |
| 42001 | grid_output_mode | U16 | 1 | enum/bit GridOutputMode | RW |  |  |
| 42002 | islanding_protection | U16 | 1 | bool | RW |  |  |
| 42003 | insulation_resistance_protection_threshold | U16 | 100 | MOhm | RW |  |  |
| 42054 | mppt_multimodal_scanning | U16 | 1 | bool | RW |  |  |
| 42055 | mppt_scanning_interval | U16 | 1 | minutes | RW |  |  |
| 42056 | mppt_predicted_power | U32 | 1 | W | R |  |  |
| 42114 | communication_interrupt_shutdown | U16 | 1 | bool | RW |  |  |
| 42115 | communication_resume_startup | U16 | 1 | bool | RW |  |  |
| 42178 | maximum_active_power | U32 | 1 | W | R |  | x |
| 42181 | inner_pid_running_mode | U16 | 1 | enum/bit InnerPidRunningMode | RW |  |  |
| 42213 | power_meter_power_direction | U16 | 1 | enum/bit MeterPowerDirection | RW |  |  |
| 42726 | alarm_clearance | U16 | 1 |  | W |  |  |
| 42730 | afci_mode | U16 | 1 | enum/bit AfciMode | RW |  |  |
| 42731 | afci_self_check | U16 | 1 |  | W |  |  |
| 42733 | auto_start_recovery | U16 | 1 | bool | RW |  |  |
| 42900 | daylight_saving_time | U16 | 1 | bool | RW |  |  |
| 43006 | time_zone | I16 | 1 | min | RW |  | x |
| 43676 | restore_default_settings | U16 | 1 |  | W |  |  |
| 43677 | clear_performance_data | U16 | 1 |  | W |  |  |
| 45007 | afci_sc_register_v3 | U16 | 1 |  | RW |  |  |
| 45052 | wlan_wakeup | I16 | 1 | enum/bit WlanWakeup | RW |  | x |

## Impostazioni batteria e limiti di rete (47000–49999)

| Indirizzo | Nome | Tipo | Gain | Unità | Accesso | kw | PDF |
|---|---|---|---|---|---|---|---|
| 47000 | storage_unit_1_product_model | U16 | 1 | enum/bit StorageProductModel | R |  | x |
| 47004 | storage_working_mode_a | I16 | 1 | enum/bit StorageWorkingModesA | R |  |  |
| 47027 | storage_time_of_use_price | I16 | 1 | bool | R |  |  |
| 47028 | storage_lg_resu_time_of_use_price_periods | LG_RESU_TimeOfUses |  |  | RW |  | x |
| 47069 | storage_lcoe | U32 | 1000 |  | R |  |  |
| 47075 | storage_maximum_charging_power | U32 | 1 | W | RW |  | x |
| 47077 | storage_maximum_discharging_power | U32 | 1 | W | RW |  | x |
| 47079 | storage_power_limit_grid_tied_point | I32 | 1 | W | R |  |  |
| 47081 | storage_charging_cutoff_capacity | U16 | 10 | % | RW | x | x |
| 47082 | storage_discharging_cutoff_capacity | U16 | 10 | % | RW | x | x |
| 47083 | storage_forced_charging_and_discharging_period | U16 | 1 | min | RW |  | x |
| 47084 | storage_forced_charging_and_discharging_power | I32 | 1 | W | R |  | x |
| 47086 | storage_working_mode_settings | U16 | 1 | enum/bit StorageWorkingModesC | RW | x | x |
| 47087 | storage_charge_from_grid_function | U16 | 1 | bool | RW |  | x |
| 47088 | storage_grid_charge_cutoff_state_of_charge | U16 | 10 | % | RW |  | x |
| 47089 | storage_unit_2_product_model | U16 | 1 | enum/bit StorageProductModel | R |  | x |
| 47100 | storage_forcible_charge_discharge_write | U16 | 1 | enum/bit StorageForcibleChargeDischarge | RW |  | x |
| 47101 | storage_forcible_charge_discharge_soc | U16 | 10 | % | RW |  | x |
| 47102 | storage_backup_power_state_of_charge | U16 | 10 | % | RW |  | x |
| 47107 | storage_unit_1_no | U16 | 1 |  | R |  | x |
| 47108 | storage_unit_2_no | U16 | 1 |  | R |  | x |
| 47200 | storage_fixed_charging_and_discharging_periods | ChargeDischargePeriods |  |  | RW |  | x |
| 47242 | storage_power_of_charge_from_grid | U32 | 1 | W | RW |  | x |
| 47244 | storage_maximum_power_of_charge_from_grid | U32 | 1 | W | RW |  | x |
| 47246 | storage_forcible_charge_discharge_setting_mode | U16 | 1 | enum/bit StorageForcibleChargeDischargeTargetMode | RW |  | x |
| 47247 | storage_forcible_charge_power | U32 | 1 |  | RW |  | x |
| 47249 | storage_forcible_discharge_power | U32 | 1 |  | RW |  | x |
| 47255 | storage_huawei_luna2000_time_of_use_charging_and_discharging_periods | HUAWEI_LUNA2000_TimeOfUses |  |  | RW |  | x |
| 47299 | storage_excess_pv_energy_use_in_tou | U16 | 1 | enum/bit StorageExcessPvEnergyUseInTOU | RW |  | x |
| 47415 | active_power_control_mode | U16 | 1 | enum/bit ActivePowerControlMode | RW |  | x |
| 47416 | maximum_feed_grid_power_watt | I32 | 1 | W | RW |  | x |
| 47418 | maximum_feed_grid_power_percent | I16 | 10 | % | RW |  | x |
| 47419 | active_power_limitation_mode | U16 | 1 | enum/bit ActivePowerLimitationMode | RW |  |  |
| 47420 | active_power_adjustment_period | U16 | 10 | s | RW |  |  |
| 47421 | active_power_max_protection_time | U16 | 10 | s | RW |  |  |
| 47422 | active_power_control_hysteresis | U32 | 1000 | kW | RW |  |  |
| 47424 | active_power_fail_safe_threshold | U16 | 10 | % | RW |  |  |
| 47425 | reactive_power_control_mode | U16 | 1 | enum/bit ReactivePowerControlMode | RW |  |  |
| 47428 | reactive_power_target_power_factor | I16 | 1000 |  | RW |  |  |
| 47429 | reactive_power_adjustment_period | U16 | 10 | s | RW |  |  |
| 47432 | reactive_power_fail_safe_threshold | I16 | 1000 |  | RW |  |  |
| 47433 | pv_plant_ac_capacity | U32 | 1000 | kW | RW |  |  |
| 47435 | pv_plant_dc_capacity | U32 | 1000 | kW | RW |  |  |
| 47438 | pv_plant_id | String |  |  | RW |  |  |
| 47451 | pv_plant_remote_output_control_server | String |  |  | RW |  |  |
| 47481 | pv_plant_output_control_duration | U16 | 1 | min | RW |  |  |
| 47589 | remote_charge_discharge_control_mode | I16 | 1 | enum/bit RemoteChargeDischargeControlMode | RW |  | x |
| 47590 | dongle_plant_maximum_charge_from_grid_power | U32 | 1 | W | RW |  | x |
| 47592 | storage_maximum_grid_power_during_discharge | U16 | 1 | W | RW |  |  |
| 47593 | storage_adjustment_deadband | U16 | 1 | W | RW |  |  |
| 47604 | backup_switch_to_off_grid | U16 | 1 |  | RW |  | x |
| 47605 | backup_voltage_independent_operation | U16 | 1 | enum/bit BackupVoltageIndependentOperation | RW |  | x |
| 47675 | default_maximum_feed_in_power | I32 | 1 | W | RW |  | x |
| 47677 | default_active_power_change_gradient | U32 | 1000 | %/s | R |  | x |
| 47750 | storage_unit_1_pack_1_no | U16 | 1 |  | R |  | x |
| 47751 | storage_unit_1_pack_2_no | U16 | 1 |  | R |  | x |
| 47752 | storage_unit_1_pack_3_no | U16 | 1 |  | R |  | x |
| 47753 | storage_unit_2_pack_1_no | U16 | 1 |  | R |  | x |
| 47754 | storage_unit_2_pack_2_no | U16 | 1 |  | R |  | x |
| 47755 | storage_unit_2_pack_3_no | U16 | 1 |  | R |  | x |
| 47780 | storage_recharge_signal | U16 | 1 |  | RW |  |  |
| 47783 | storage_recharge_target_soc | U16 | 10 | % | RW |  |  |
| 47842 | storage_ess_low_power | U16 | 1 | bool | RW |  |  |
| 47844 | storage_unit_1_pack_4_no | U16 | 1 |  | R |  |  |
| 47954 | storage_capacity_control_mode | U16 | 1 | enum/bit StorageCapacityControlMode | RW |  | x |
| 47955 | storage_capacity_control_soc_peak_shaving | U16 | 10 | % | RW |  | x |
| 47956 | storage_capacity_control_periods | PeakSettingPeriods |  |  | RW |  | x |
| 48020 | sun2000_emma | U16 | 1 | bool | RW |  | x |
## Solo nel documento Huawei, non nella libreria

Descrizioni ricavate dall'estrazione del testo del PDF: controllare tipo e gain sul documento prima di usarli.

| Indirizzo | Contenuto |
|---|---|
| 35127 | Stato del sistema di gestione, cioè il cloud (U16, valori non documentati) |
| 35136, 35138, 35139, 35141, 35143, 35145, 35155 | Diagnosi curva I-V: stato e licenza |
| 35249, 35250, 35252, 35254, 35264, 35265, 35266 | Modulo 4G: stato, IP, maschera, IMEI, segnale, tentativi, PIN |
| 35268 | Dato grezzo riservato (MLD/Bytes) |
| 35302 | Regolazione potenza attiva: valore (la libreria usa 35301) |
| 35304, 35305, 35307 | Regolazione potenza reattiva: modo, valore, comando |
| 37202 | Ottimizzatori (vedi PDF) |
| 37928 | Calibrazione SOH della batteria |
| 40120 | Limite di potenza attiva in kW (RW) |
| 40133, 40154, 40175 | Curve caratteristiche di rete (RW) |
| 42015, 42017, 42019 | Gradienti e durata della regolazione di rete (RW) |
| 42405, 42809 | Failsafe: potenza attiva, reattiva notturna (RW) |
| 43098 | Crittografia TLS verso il sistema di gestione, cioè il cloud (0 disattivata, 1 attiva) (RW) |
| 45086 | Regolazione rapida di potenza (RW) |
| 47106 | Batteria: modello del prodotto (0 nessuno, 1 LG RESU, 2 Huawei LUNA2000) (RW) |
| 47674 | Controllo remoto di carica e scarica (RW) |
| 48089, 48090 | Backup Box: modello e impostazione tra le fasi (RW) |
